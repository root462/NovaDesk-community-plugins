import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' show PointerDeviceKind;

import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart' show FButton, FLucideIcons;

import '../lib/account_workspace_registry.dart';
import '../lib/app_sidebar.dart';
import '../lib/compact_accounts_table.dart';
import '../lib/login_batch.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import '../lib/plugin_rewards.dart';
import '../lib/plugin_runtime.dart';
import '../lib/plugin_zcode_rewards.dart';
import '../lib/workspace_accounts.dart';
import '../lib/zcode_api.dart';
import 'desktop_test_app.dart';
import 'memory_account_store.dart';
import 'temp_directory.dart';

class _Harness {
  _Harness(
    this.directory,
    this.runtime,
    this.accounts,
    this.store,
    this._cleanup,
  );
  final Directory directory;
  final PluginRuntime runtime;
  final PluginAccounts accounts;
  final MemoryAccountStore store;
  final Future<void> Function() _cleanup;
  late PluginRewards rewards;
  DateTime now = DateTime.utc(2026, 11, 8, 1);
  String get key => accounts.accounts.single.key;
  String identity([String? slot]) {
    final row = store.data['accounts'][slot ?? key];
    return pluginRewardIdentity(row['provider'], row['realm'], row['uid']);
  }

  Map get reward =>
      store.data['rewards']?[identity()] ??
      store.data['accounts'][key]['reward'] ??
      {};
  Future<String> addSlot(
    String slot, {
    String uid = 'official',
    String? providerId,
  }) async {
    final provider =
        providerId ?? (store.data['accounts'] as Map).values.first['provider'];
    final next = '$provider#$slot';
    await runtime.call('import', {
      'provider': provider,
      'key': next,
      'auth': {
        'type': 'oauth',
        'uid': uid,
        'accountId': uid,
        'access': 'fake',
        'refresh': '',
        'expires': 0,
      },
    });
    await accounts.refresh();
    return next;
  }

  List<Map> get hooks => File('${directory.path}/hooks.jsonl').existsSync()
      ? File('${directory.path}/hooks.jsonl')
            .readAsLinesSync()
            .map((s) => jsonDecode(s) as Map)
            .toList()
      : [];
  List<Map> get reads => File('${directory.path}/reads.jsonl').existsSync()
      ? File('${directory.path}/reads.jsonl')
            .readAsLinesSync()
            .map((s) => jsonDecode(s) as Map)
            .toList()
      : [];
  Future<void> control(Map<String, dynamic> value) =>
      File('${directory.path}/control.json').writeAsString(jsonEncode(value));
  Future<void> legacy(Map<String, dynamic> value) => accounts.edit((data) {
    data['accounts'][key]['legacy'] = value;
    (data['accounts'][key] as Map).remove('reward');
    (data['rewards'] as Map?)?.remove(identity());
  });
  Future<void> waitForHook() async {
    for (var i = 0; i < 200 && hooks.isEmpty; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(hooks, isNotEmpty);
  }

  Future<void> waitForRead() async {
    for (var i = 0; i < 200 && reads.isEmpty; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(reads, isNotEmpty);
  }

  Future<void> release() =>
      File('${directory.path}/release').writeAsString('yes');
  Future<void> close() => _cleanup();

  static Future<_Harness> open({
    String uid = 'official',
    bool checkin = true,
    bool checkinStatus = true,
    String provider = 'fixture',
    List<String> additionalProviders = const [],
  }) async {
    final directory = await createTestTempDir('loongpass-rewards-');
    final plugin = File('${directory.path}/plugin.mjs');
    await plugin.writeAsString('''
      import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
      globalThis.fetch = async () => { throw new Error('No network in reward tests'); };
      const readFacts = () => {
        const revisions = readdirSync('facts').filter(name => name.endsWith('.json'));
        const latest = revisions.sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0];
        return JSON.parse(readFileSync('facts/' + latest, 'utf8'));
      };
      export const Rewards = async (_, options) => ({
        config: async cfg => { cfg.provider = { [options.provider]: {name: 'Synthetic', api: 'https://fixture.invalid/v1', models: {synthetic: {name: 'Synthetic'}}}}; },
        auth: {
          provider: options.provider, methods: [],
          loader: async () => ({baseURL: 'https://fixture.invalid/v1', apiKey: 'fake'}),
          usage: async () => {
            if (existsSync('hold-usage')) {
              appendFileSync('usage-providers', options.provider + '\\n');
              while (!existsSync('release')) await Bun.sleep(5);
            }
            return {windows: [{name: 'Credits', amount: 99999.125, limit: 100000, unit: 'credits'}]};
          },
          checkinStatus: options.checkinStatus ? async () => {
            const control = JSON.parse(readFileSync('control.json', 'utf8'));
            const facts = readFacts();
            appendFileSync('reads.jsonl', JSON.stringify(Object.values(facts.rewards ?? {})[0] ?? {}) + '\\n');
            while (control.holdRead && !existsSync('release')) await Bun.sleep(5);
            if (control.failRead) throw new Error('private-token-do-not-save');
            return control.status ?? {outcome: 'claimable'};
          } : undefined,
          checkin: options.checkin ? async (_getAuth, _provider, context) => {
            const control = JSON.parse(readFileSync('control.json', 'utf8'));
            const facts = readFacts();
            appendFileSync('hooks.jsonl', JSON.stringify({...Object.values(facts.rewards ?? {})[0], dispatchScope: context?.expectedScope}) + '\\n');
            while (control.hold && !existsSync('release')) await Bun.sleep(5);
            if (control.fail) throw new Error('transport failed with private-token-do-not-save');
            return control.reply ?? {outcome: 'claimed', credit: 12.5, streak: 3, message: 'Synthetic receipt'};
          } : undefined,
        },
      });
    ''');
    final runtime = await PluginRuntime.start(
      executable: Platform.environment['LOONGPASS_BUN'] ?? 'bun',
      hostPath: File(
        '${Platform.environment['LOONGPASS_CHECKIN_RUNTIME'] ?? 'runtime'}/vendor/novadesk/host.js',
      ).absolute.path,
      launcherPath: File('runtime/launcher.mjs').absolute.path,
      directory: directory.path,
      plugins: [
        for (final id in [provider, ...additionalProviders])
          {
            'spec': 'synthetic',
            'target': plugin.path,
            'options': {
              'provider': id,
              'checkin': checkin,
              'checkinStatus': checkinStatus,
            },
          },
      ],
    );
    final store = MemoryAccountStore(directory.path);
    var closed = false;
    PluginAccounts? accounts;
    PluginRewards? rewards;
    Future<void> cleanup() async {
      if (closed) return;
      closed = true;
      if (await directory.exists()) {
        await File('${directory.path}/release').writeAsString('yes');
      }
      await rewards?.close();
      await accounts?.close();
      await runtime.close();
    }

    addTearDown(cleanup);
    final snapshots = await Directory('${directory.path}/facts').create();
    store.afterWrite = () async {
      // A Windows hook may still have the previous revision open for reading.
      final revision = store.revision;
      final staged = File('${snapshots.path}/$revision.tmp');
      await staged.writeAsString(jsonEncode(store.data));
      await staged.rename('${snapshots.path}/$revision.json');
    };
    accounts = PluginAccounts(
      runtime: runtime,
      directory: directory.path,
      store: store,
      enabledProviders: {provider, ...additionalProviders},
    );
    await runtime.call('import', {
      'provider': provider,
      'key': '$provider#a',
      'auth': {
        'type': 'oauth',
        'uid': uid,
        'accountId': uid,
        'access': 'fake',
        'refresh': provider == 'zcode' ? jsonEncode({'site': 'bigmodel'}) : '',
        'expires': 0,
      },
    });
    await accounts.start();
    await accounts.refresh();
    final harness = _Harness(directory, runtime, accounts, store, cleanup);
    rewards = PluginRewards(
      accounts,
      now: () => harness.now,
      timers: false,
    );
    harness.rewards = rewards;
    await harness.control({});
    return harness;
  }
}

class _Zcode extends PluginZcodeRewards {
  _Zcode(super.accounts);
  var claims = 0, refreshes = 0;
  @override
  Future<void> claim(
    String key, {
    Future<String?> Function(ZcodeCaptchaConfig)? verify,
  }) async {
    claims++;
  }

  @override
  Future<void> refresh(String key) async {
    refreshes++;
  }
}

void main() {
  Future<_Harness> open({
    String uid = 'official',
    bool checkin = true,
    bool checkinStatus = true,
    String provider = 'fixture',
    List<String> additionalProviders = const [],
  }) => _Harness.open(
    uid: uid,
    checkin: checkin,
    checkinStatus: checkinStatus,
    provider: provider,
    additionalProviders: additionalProviders,
  );

  test(
    'starting with a legacy enabled account only observes the claim window',
    () async {
      final harness = await open(provider: 'minimax-code');
      await harness.accounts.edit((data) {
        data['accounts'][harness.key]['automatic'] = true;
      });
      await harness.control({
        'status': {
          'outcome': 'claimable',
          'scope': 'current-window',
          'until': '2026-11-09T02:00:00Z',
        },
      });
      await harness.rewards.start();
      await harness.waitForRead();
      await harness.rewards.refresh(harness.key);
      expect(harness.hooks, isEmpty);
      expect(harness.reward['status'], 'claimable');
      await harness.rewards.claim(harness.key);
      expect(harness.hooks.single['dispatchScope'], 'current-window');
    },
  );

  testDesktopWidgets(
    'overview and sidebar share an explicitly started regional batch',
    (tester) async {
      final harness = (await tester.runAsync(
        () => open(provider: 'minimax-code', additionalProviders: ['minimax-code-global']),
      ))!;
      final domestic = harness.key;
      final global = (await tester.runAsync(
        () => harness.addSlot('global', providerId: 'minimax-code-global'),
      ))!;
      final registry = AccountWorkspaceRegistry();
      final navigation = GlobalKey<AppWorkspaceState>();
      addTearDown(registry.dispose);
      for (final (app, key) in [
        (ManagedApp.minimaxCn, domestic),
        (ManagedApp.minimax, global),
      ]) {
        registry.publish(app, harness, [
          AccountTableEntry(
            id: key,
            label: 'Demo ${app.label}',
            identity: 'synthetic',
            balance: '—',
            status: '已保存',
            details: const SizedBox(),
          ),
        ]);
      }
      await tester.pumpWidget(
        DesktopTestApp(
          home: AppWorkspace(
            key: navigation,
            pages: const {},
            sections: {
              WorkspaceSection.overview: WorkspaceOverviewPage(
                registry: registry,
                rewards: harness.rewards,
                onOpenApp: (_) {},
                onOpenRewards: () => navigation.currentState!.selectSection(
                  WorkspaceSection.activity,
                ),
              ),
              WorkspaceSection.activity: WorkspaceActivityPage(
                registry: registry,
                rewards: harness.rewards,
              ),
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('nav-activity')));
      await tester.pumpAndSettle();
      expect(find.text('一键辅助签到（2）'), findsOneWidget);
      expect(find.text('Demo MiniMax CN'), findsOneWidget);
      expect(find.text('Demo MiniMax'), findsOneWidget);
      await tester.tap(find.byKey(const Key('nav-overview')));
      await tester.pumpAndSettle();
      expect(harness.hooks, isEmpty);
      final button = find.descendant(
        of: find.byKey(const ValueKey('reward-batch-action')),
        matching: find.byType(FButton),
      );
      final label = find.text('一键辅助签到（2）');
      final icon = find.descendant(
        of: button,
        matching: find.byIcon(FLucideIcons.triangleAlert),
      );
      final warning = find.text('有概率被封号或限制使用，使用者自行承担责任。');
      expect(icon, findsOneWidget);
      expect(
        tester.getRect(icon).left,
        greaterThan(tester.getRect(label).right),
      );
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer(location: Offset.zero);
      await mouse.moveTo(tester.getCenter(label));
      await tester.pump(const Duration(milliseconds: 250));
      await tester.pumpAndSettle();
      expect(warning, findsOneWidget);
      await mouse.removePointer();
      await tester.pump(const Duration(milliseconds: 250));
      await tester.pumpAndSettle();
      expect(warning, findsNothing);
      await tester.tap(icon);
      await tester.pumpAndSettle();
      expect(warning, findsOneWidget);
      expect(harness.rewards.batch.value, isNull);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(warning, findsNothing);
      await tester.runAsync(() async {
        final completed = Completer<void>();
        final batch = harness.rewards.batch;
        void whenComplete() {
          final current = batch.value;
          if (current != null && current.checked == current.total) {
            completed.complete();
          }
        }

        batch.addListener(whenComplete);
        try {
          await tester.tap(label);
          await completed.future.timeout(const Duration(seconds: 30));
        } finally {
          batch.removeListener(whenComplete);
        }
      });
      expect(harness.rewards.batch.value!.failures, isEmpty);
      for (final slot in [domestic, global]) {
        final reward = harness.store.data['rewards'][harness.identity(slot)];
        expect(reward['status'], 'claimed', reason: slot);
        expect(reward['credit'], 12.5, reason: slot);
      }
      expect(harness.rewards.candidates, isEmpty);
      await tester.pumpAndSettle();
      expect(find.text('本次已核对 2 个账号'), findsOneWidget);
      expect(find.text('一键辅助签到（0）'), findsOneWidget);
      await tester.tap(icon);
      await tester.pumpAndSettle();
      expect(warning, findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      Focus.of(tester.element(icon)).requestFocus();
      await tester.pumpAndSettle();
      expect(warning, findsOneWidget);
      expect(harness.hooks, hasLength(2));
    },
  );

  test('status failure creates no claim intent and a later successful read may claim', () async {
    final h = await open();
    await h.control({'failRead': true});
    await h.rewards.claim(h.key);
    expect(h.hooks, isEmpty);
    expect(h.reward['status'], 'unavailable');
    expect(h.reward['attemptId'], isNull);
    expect(
      jsonEncode(h.store.data),
      isNot(contains('private-token-do-not-save')),
    );
    await h.control({});
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(1));
    expect(h.reward['status'], 'claimed');
  });

  test('readonly refresh records official done without invoking a claim or inventing a grant', () async {
    final h = await open();
    await h.control({
      'status': {'outcome': 'done', 'scope': 'official-day-a'},
    });
    await h.rewards.refresh(h.key);
    expect(h.hooks, isEmpty);
    expect(h.reward['status'], 'done');
    expect(h.reward['scope'], 'official-day-a');
    expect(h.reward.containsKey('attemptId'), false);
    expect(h.reward.containsKey('credit'), false);
  });

  test('An account receipt keeps the awarded credit expiry separate from the next campaign', () async {
    final h = await open(provider: 'minimax-code');
    await h.control({
      'reply': {
        'outcome': 'claimed',
        'credit': 3.125,
        'creditExpiresAt': '2026-12-20T06:30:00.125314Z',
        'until': '2026-11-09T02:00:00Z',
      },
    });
    await h.rewards.claim(h.key);
    expect(h.reward['status'], 'claimed');
    expect(h.reward['credit'], 3.125);
    expect(h.reward['unit'], 'credits');
    expect(h.reward['until'], '2026-11-09T02:00:00.000Z');
    expect(h.reward['creditExpiresAt'], '2026-12-20T06:30:00.125314Z');
    expect(h.reward.containsKey('buckets'), false);
  });

  test('a read-only inactive observation can become claimable within the same scope', () async {
    final h = await open();
    await h.control({
      'status': {'outcome': 'inactive', 'scope': 'cycle-a'},
    });
    await h.rewards.refresh(h.key);
    expect(h.reward.containsKey('attemptId'), false);
    expect(h.rewards.hasOpenOffer(h.accounts.accounts.single), isFalse);
    h.now = DateTime.parse(h.reward['until']).add(const Duration(seconds: 1));
    expect(h.rewards.hasOpenOffer(h.accounts.accounts.single), isTrue);
    h.now = DateTime.parse(h.reward['until']).add(const Duration(seconds: 1));
    await h.control({
      'status': {'outcome': 'claimable', 'scope': 'cycle-a'},
    });
    await h.rewards.claim(h.key);
    expect(h.reward['status'], 'claimed');
    expect(h.hooks, hasLength(1));
  });

  for (final amount in [null, 0, 12.5]) {
    test(
      'claim receipt retains ${amount ?? 'unknown'} native credits without inventing zero',
      () async {
        final h = await open();
        await h.control({
          'reply': {'outcome': 'claimed', if (amount != null) 'credit': amount},
        });
        await h.rewards.claim(h.key);
        expect(h.reward['status'], 'claimed');
        expect(h.reward['credit'], amount);
        expect(h.reward.containsKey('credit'), amount != null);
        expect(h.reward['unit'], amount != null ? 'credits' : null);
      },
    );
  }

  test(
    'unsupported readonly status still permits the initial Loomy daily claim',
    () async {
      final h = await open(provider: 'loomy', checkinStatus: false);
      await h.rewards.refresh(h.key);
      expect(h.hooks, isEmpty);
      await h.control({'fail': true});
      await h.rewards.claim(h.key);
      expect(h.hooks, hasLength(1));
      h.now = h.now.add(const Duration(days: 3));
      await h.rewards.claim(h.key);
      expect(h.hooks, hasLength(1));
      expect(h.reward['status'], 'pending');
    },
  );

  test('same official scope reconciles a lost reply without resubmitting the claim', () async {
    final h = await open();
    await h.control({
      'status': {'outcome': 'claimable', 'scope': 'official-cycle-a'},
      'fail': true,
    });
    await h.rewards.claim(h.key);
    expect(h.reward['status'], 'pending');
    expect(h.reward['scope'], 'official-cycle-a');
    expect(h.hooks.single['dispatchScope'], 'official-cycle-a');
    await h.control({
      'status': {
        'outcome': 'done',
        'scope': 'official-cycle-a',
        'credit': 12.5,
        'until': '2026-11-09T02:00:00Z',
      },
    });
    await h.rewards.refresh(h.key);
    expect(h.reward['status'], 'done');
    expect(h.reward['credit'], 12.5);
    expect(h.reward['until'], '2026-11-09T02:00:00.000Z');
    expect(h.hooks, hasLength(1));
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(1));
  });

  for (final mismatch in ['scope', 'uid', 'realm', 'missing scope']) {
    test(
      'official done cannot reconcile a pending record with mismatched $mismatch',
      () async {
        final h = await open();
        await h.control({
          'status': {'outcome': 'claimable', 'scope': 'cycle-a'},
          'fail': true,
        });
        await h.rewards.claim(h.key);
        await h.accounts.edit((data) {
          final reward = data['rewards'][h.identity()] as Map;
          if (mismatch == 'missing scope') {
            reward.remove('scope');
          } else {
            reward[mismatch] = 'other';
          }
        });
        await h.control({
          'status': {'outcome': 'done', 'scope': 'cycle-a', 'credit': 12.5},
        });
        await h.rewards.refresh(h.key);
        h.now = h.now.add(const Duration(days: 2));
        await h.rewards.claim(h.key);
        expect(h.reward['status'], 'pending');
        expect(h.hooks, hasLength(1));
      },
    );
  }

  test(
    'readonly claimable and unknown answers never clear an uncertain write',
    () async {
      final h = await open();
      await h.control({
        'status': {'outcome': 'claimable', 'scope': 'cycle-a'},
        'fail': true,
      });
      await h.rewards.claim(h.key);
      for (final outcome in [
        'claimable',
        'unknown',
        'inactive',
        'ineligible',
        'captcha',
      ]) {
        await h.control({
          'status': {'outcome': outcome, 'scope': 'cycle-a'},
        });
        await h.rewards.refresh(h.key);
        expect(h.reward['status'], 'pending');
      }
      expect(h.hooks, hasLength(1));
    },
  );

  test('replacing an account during preflight stops before a durable intent or a claim', () async {
    final h = await open();
    await h.control({'holdRead': true});
    final claim = h.rewards.claim(h.key);
    await h.waitForRead();
    expect(h.reads.single['status'], isNot('pending'));
    await h.accounts.edit(
      (data) => data['accounts'][h.key]['registrationId'] = 'replaced',
    );
    final rejected = expectLater(claim, throwsStateError);
    await h.release();
    await rejected;
    expect(h.hooks, isEmpty);
    expect(h.reward['status'], isNot('pending'));
  });

  test('startup returns before network work and close drains an accepted operation', () async {
    final h = await open();
    await h.control({'hold': true});
    await h.rewards.start().timeout(const Duration(seconds: 1));
    final manual = h.rewards.claim(h.key);
    await h.waitForHook();
    var closed = false;
    final close = h.rewards.close().then((_) => closed = true);
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(closed, false);
    await h.release();
    await close;
    await manual;
    expect(h.reward['status'], 'claimed');
  });

  test('durable pending precedes native hook and exact native credits are retained', () async {
    final h = await open();
    await h.control({
      'reply': {
        'outcome': 'claimed',
        'credit': 12.5,
        'streak': 3,
        'message': 'Synthetic receipt',
        'until': '2026-11-08T18:00:00.000Z',
      },
    });
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(1));
    expect(h.hooks.single['status'], 'pending');
    expect(h.hooks.single['attemptId'], isNotEmpty);
    expect(h.reward['status'], 'claimed');
    expect(
      h.reward['credit'],
      12.5,
    ); // 25 half-credits = exactly 12.5 native credits.
    expect(h.reward['unit'], 'credits');
    expect(h.reward['streak'], 3);
    expect(h.reward['message'], 'Synthetic receipt');
    expect(h.reward['until'], '2026-11-08T18:00:00.000Z');
    expect(h.reward.containsKey('confirmedAt'), false);
    expect(h.reward.containsKey('awardedAt'), false);
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(1));
    h.now = DateTime.utc(2026, 11, 8, 16);
    await h.rewards.claim(h.key);
    // The native boundary is 18:00 UTC, not midnight in Beijing.
    expect(h.hooks, hasLength(1));
  });

  test(
    'lost native reply remains pending across refresh, restart and later days',
    () async {
      final h = await open();
      await h.control({'fail': true});
      await h.rewards.claim(h.key);
      expect(h.reward['status'], 'pending');
      expect(
        jsonEncode(h.store.data),
        isNot(contains('private-token-do-not-save')),
      );
      await h.rewards.refresh(h.key);
      expect(h.reward['status'], 'pending');
      await h.rewards.close();
      h.now = h.now.add(const Duration(days: 2));
      h.rewards = PluginRewards(h.accounts, now: () => h.now, timers: false);
      await h.rewards.start();
      await h.rewards.claim(h.key);
      expect(h.hooks, hasLength(1));
    },
  );

  test(
    'native failed outcome never schedules a second uncertain call',
    () async {
      final h = await open();
      await h.control({
        'reply': {
          'outcome': 'failed',
          'credit': 0,
          'message': 'unknown',
          'until': '2026-11-08T02:00:00.000Z',
        },
      });
      await h.rewards.claim(h.key);
      h.now = DateTime.utc(2026, 11, 10);
      await h.rewards.claim(h.key);
      expect(h.reward['status'], 'pending');
      expect(h.reward['outcome'], 'failed');
      expect(h.hooks, hasLength(1));
    },
  );

  test('failure to save intent prevents the hook; lost result persistence leaves pending', () async {
    final h = await open();
    h.store.beforeWrite = () async {
      throw StateError('disk unavailable');
    };
    await expectLater(h.rewards.claim(h.key), throwsStateError);
    expect(h.hooks, isEmpty);
    h.store.beforeWrite = null;
    await h.control({'hold': true});
    final claim = h.rewards.claim(h.key);
    await h.waitForHook();
    h.store.beforeWrite = () async {
      throw StateError('disk unavailable');
    };
    final rejected = expectLater(claim, throwsStateError);
    await h.release();
    await rejected;
    expect(h.reward['status'], 'pending');
    h.store.beforeWrite = null;
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(1));
  });

  test('uncertain intent acknowledgement cannot be retried from a stale in-memory snapshot', () async {
    final h = await open();
    final mirrorFacts = h.store.afterWrite;
    h.store.afterWrite = () async {
      throw StateError('commit acknowledgement lost');
    };
    await expectLater(h.rewards.claim(h.key), throwsStateError);
    expect(h.reward['status'], 'pending');
    h.store.afterWrite = mirrorFacts;
    await h.rewards.claim(h.key);
    expect(h.hooks, isEmpty);
  });

  test('same-account calls serialize and archive a known cycle before the next Beijing day', () async {
    final h = await open();
    await Future.wait([h.rewards.claim(h.key), h.rewards.claim(h.key)]);
    expect(h.hooks, hasLength(1));
    expect(h.reward['until'], '2026-11-08T16:00:00.000Z');
    h.now = DateTime.utc(2026, 11, 8, 16);
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(2));
    expect((h.reward['history'] as List).single['credit'], 12.5);
    expect((h.reward['history'] as List).single['status'], 'claimed');
  });

  test('a login batch checks only its current registrations and deduplicates inside that scope', () async {
    final h = await open();
    final first = h.key;
    final mirror = await h.addSlot('mirror');
    final other = await h.addSlot('other', uid: 'other');
    final outside = await h.addSlot('outside', uid: 'outside');
    final refs = {for (final a in h.accounts.accounts) a.key: a.registration};
    expect(h.rewards.candidatesFor({refs[mirror]!}).single.key, mirror);
    final result = await h.rewards.claimSelection({
      refs[first]!,
      refs[mirror]!,
      refs[other]!,
      (key: outside, id: 'previous-registration'),
    });
    expect(result!.checked, 2);
    expect(result.failures, isEmpty);
    expect(h.hooks, hasLength(2));
    final receipts = h.store.data['rewards'] as Map;
    expect(receipts.containsKey(h.identity(outside)), isFalse);
    for (final key in [first, other]) {
      expect(receipts[h.identity(key)]['credit'], 12.5);
      expect(receipts[h.identity(key)]['unit'], 'credits');
    }
    expect(await h.rewards.claimSelection({}), isNull);
  });

  test('a login batch returns its receipt while the selected balance is still loading', () async {
    final h = await open(additionalProviders: ['outside']);
    final key = h.key;
    await h.addSlot('other', providerId: 'outside', uid: 'other');
    final account = h.accounts.accounts.singleWhere((a) => a.key == key);
    await File('${h.directory.path}/hold-usage').create();
    final login = LoginBatch()..remember(account);
    final models = PluginModelService(
      accounts: h.accounts,
      store: MemoryAccountStore('login'),
    );
    final claim = login.apply(
      models,
      h.rewards,
      grants: {},
      claims: {account.registration},
    );
    try {
      await claim.timeout(const Duration(seconds: 3));
      expect(login.busy, isFalse);
      expect(login.result, contains('本期已领取'));
      expect(h.store.data['rewards'][h.identity(key)]['status'], 'claimed');
    } finally {
      await h.release();
      await claim;
      login.dispose();
      await models.close();
    }
    await h.accounts.runAccountTask(key, () async {});
    expect(await File('${h.directory.path}/usage-providers').readAsLines(), [
      'fixture',
    ]);
    expect(
      h.accounts.accounts
          .singleWhere((a) => a.key == key)
          .queriedAt!
          .isAfter(account.queriedAt!),
      isTrue,
    );
  });

  test(
    'a late balance refresh leaves a newer login in the same slot untouched',
    () async {
      final h = await open();
      final original = h.accounts.accounts.single.registration;
      await File('${h.directory.path}/hold-usage').create();
      await h.rewards.claimSelection({original});
      final reads = File('${h.directory.path}/usage-providers');
      final deadline = Stopwatch()..start();
      while (!reads.existsSync() &&
          deadline.elapsed < const Duration(seconds: 3)) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      expect(reads.existsSync(), isTrue);
      await h.accounts.authorizationSaved(original.key);
      await h.release();
      await h.accounts.runAccountTask(original.key, () async {});
      final current = h.accounts.accounts.single;
      expect(current.registration, isNot(original));
      expect(current.queriedAt, isNull);
      expect(current.error, isNull);
    },
  );

  test('a requested assisted check-in takes the next free slot ahead of queued maintenance', () async {
    final h = await open();
    final registration = h.accounts.accounts.single.registration;
    final slots = List.generate(3, (_) => Completer<void>());
    final running = [
      for (var i = 0; i < slots.length; i++)
        h.accounts.runAccountTask('busy$i#a', () => slots[i].future),
    ];
    final atMaintenance = Completer<Object?>();
    final queued = h.accounts.runAccountTask('maintenance#other', () async {
      atMaintenance.complete(h.reward['status']);
    });
    // A read for this same identity is also queued by startup.
    await h.rewards.start();
    await pumpEventQueue();
    final claim = h.rewards.claimSelection({registration});
    await pumpEventQueue();
    try {
      slots.first.complete();
      expect(
        await atMaintenance.future.timeout(const Duration(seconds: 3)),
        'claimed',
      );
    } finally {
      for (final slot in slots.skip(1)) {
        slot.complete();
      }
      await Future.wait([...running, queued, claim]);
    }
    expect(h.hooks, hasLength(1));
  });

  test('one gesture handles both old preferences and deduplicates official identities', () async {
    final h = await open();
    final first = h.key;
    final second = await h.addSlot('b', uid: 'other');
    await h.addSlot('mirror');
    await h.accounts.edit((data) {
      data['accounts'][first]['automatic'] = false;
      data['accounts'][second]['automatic'] = true;
    });
    await h.rewards.start();
    await h.rewards.refresh(first);
    expect(h.hooks, isEmpty);
    await Future.wait([h.rewards.claimAll(), h.rewards.claimAll()]);
    expect(h.hooks, hasLength(2));
    expect(h.rewards.batch.value!.checked, 2);
    for (final key in [first, second]) {
      final receipt = h.store.data['rewards'][h.identity(key)];
      expect(receipt['credit'], 12.5);
      expect(receipt['unit'], 'credits');
    }
    await h.rewards.claimAll();
    expect(h.hooks, hasLength(2));
  });

  test(
    'independent assisted check-ins overlap within the account limit',
    () async {
      final h = await open(additionalProviders: ['second']);
      await h.addSlot('b', uid: 'B');
      await h.addSlot('c', uid: 'C');
      await h.addSlot('d', uid: 'D', providerId: 'second');
      await h.control({'hold': true});
      final batch = h.rewards.claimAll();
      try {
        final deadline = Stopwatch()..start();
        while (h.hooks.length < 3 &&
            deadline.elapsed < const Duration(seconds: 3)) {
          await Future<void>.delayed(const Duration(milliseconds: 10));
        }
        expect(h.hooks, hasLength(3));
        var extraReadStarted = false;
        final extraRead = h.accounts.runAccountTask('extra#read', () async {
          extraReadStarted = true;
        });
        await pumpEventQueue();
        expect(extraReadStarted, isFalse);
        await File('${h.directory.path}/release').create();
        await extraRead;
      } finally {
        await File('${h.directory.path}/release').create();
        await batch;
      }
      expect(h.hooks, hasLength(4));
      expect(h.rewards.batch.value!.checked, 4);
      expect(h.rewards.batch.value!.failures, isEmpty);
    },
  );

  test('new accounts and a new reward window wait for another click', () async {
    final h = await open();
    final first = h.key;
    await h.rewards.start();
    await h.rewards.claimAll();
    h.now = h.now.add(const Duration(days: 1));
    final second = await h.addSlot('new', uid: 'other');
    await h.rewards.refresh(first);
    await h.rewards.refresh(second);
    expect(h.hooks, hasLength(1));
    await h.rewards.claimAll();
    expect(h.hooks, hasLength(3));
  });

  test(
    'a failed account leaves its receipt untouched and the batch continues',
    () async {
      final harness = await open();
      final first = harness.key;
      final second = await harness.addSlot('healthy', uid: 'another');
      await harness.accounts.edit((data) {
        data['accounts'][first]['reward'] = {
          'status': 'claimed',
          'history': [],
          'credit': 50,
        };
      });
      await harness.rewards.claimAll();
      expect(harness.rewards.batch.value!.failures, hasLength(1));
      expect(harness.store.data['accounts'][first]['reward']['credit'], 50);
      expect(
        harness.store.data['rewards'][harness.identity(second)]['status'],
        'claimed',
      );
      expect(harness.hooks, hasLength(1));
    },
  );

  test(
    'an incomplete persisted receipt cannot authorize another claim',
    () async {
      final h = await open();
      await h.accounts.edit((data) {
        data['accounts'][h.key]['reward'] = {
          'status': 'claimed',
          'credit': 12.5,
          'history': <dynamic>[],
        };
      });
      await expectLater(h.rewards.claim(h.key), throwsStateError);
      expect(h.hooks, isEmpty);
    },
  );

  for (final field in ['registrationId', 'uid', 'realm', 'removed']) {
    test(
      'a changed $field snapshot cannot publish a late native result',
      () async {
        final h = await open();
        await h.control({'hold': true});
        final claim = h.rewards.claim(h.key);
        final key = h.key;
        final identity = h.identity(key);
        await h.waitForHook();
        await h.accounts.edit((data) {
          data['accounts'][key][field] = field == 'removed' ? true : 'changed';
        });
        final rejected = expectLater(claim, throwsStateError);
        await h.release();
        await rejected;
        expect(h.store.data['rewards'][identity]['status'], 'pending');
      },
    );
  }

  test(
    'migrated unresolved records from every old schema prevent native dispatch',
    () async {
      final h = await open();
      final records = [
        {
          'operation': {
            'state': 'unknown',
            'day': '2026-11-01',
            'points': 12.5,
          },
        },
        {
          'operation': {'state': 'claimed', 'day': '2026-11-08'},
          'unresolvedOperations': [
            {'state': 'pending', 'day': '2026-11-01'},
          ],
        },
        {
          'claims': {
            '["official","campaign"]': {
              'state': 'pending',
              'target': {'endAt': 1},
            },
          },
        },
        {
          'journal': {
            'latest': {
              'settled': 'unconfirmed',
              'receipt': 'claimed',
              'day': '2026-11-01',
            },
            'successful': {'settled': 'claimed', 'day': '2026-10-31'},
          },
        },
        {
          'claims': {
            '2026-11-01': {'outcome': 'unknown', 'baseline': 100},
          },
        },
        {
          'journals': {
            '2026-11-01': {'state': 'intent'},
            '2026-11-08': {'state': 'claimed', 'amount': 5000},
          },
        },
      ];
      for (final legacy in records) {
        await h.legacy(legacy);
        await h.rewards.claim(h.key);
        expect(h.reward['status'], 'pending');
        expect(h.reward['legacyPaths'], isNotEmpty);
        expect(h.reward['legacyEvidence'], legacy);
        expect(h.store.data['accounts'][h.key]['reward'], isNull);
      }
      expect(h.hooks, isEmpty);
    },
  );

  test('a known migrated daily receipt blocks the same day and retains its exact amount', () async {
    final h = await open();
    await h.legacy({
      'operation': {'state': 'claimed', 'day': '2026-11-08', 'points': 12.5},
    });
    await h.rewards.claim(h.key);
    expect(h.hooks, isEmpty);
    expect(h.reward['credit'], 12.5);
    expect(h.reward['day'], '2026-11-08');
    h.now = DateTime.utc(2026, 11, 8, 16);
    await h.rewards.claim(h.key);
    expect(h.hooks, hasLength(1));
    expect((h.reward['history'] as List).single['credit'], 12.5);
  });

  test('unknown official identity or a missing advertised native hook cannot claim', () async {
    for (final h in [await open(uid: ''), await open(checkin: false)]) {
      await expectLater(h.rewards.claim(h.key), throwsStateError);
      expect(h.hooks, isEmpty);
    }
  });

  for (final known in [false, true]) {
    test(
      'removed random slot preserves ${known ? 'receipt' : 'unknown'} on re-add',
      () async {
        final h = await open();
        final old = h.key;
        final original = Map<String, dynamic>.from(
          h.store.data['accounts'][old],
        );
        await h.accounts.remove(old);
        await h.accounts.edit((data) {
          data['accounts']['fixture#random-legacy-slot'] = {
            ...original,
            'removed': true,
            'legacy': {
              'operation': {
                'state': known ? 'claimed' : 'unknown',
                'day': '2026-11-08',
                'points': 12.5,
              },
            },
          };
        });
        final next = await h.addSlot('replacement');
        await h.rewards.claim(next);
        expect(h.hooks, isEmpty);
        expect(h.reward['status'], known ? 'claimed' : 'pending');
        if (known) expect(h.reward['credit'], 12.5);
        expect(
          h.accounts.accounts.single.facts['reward']['status'],
          h.reward['status'],
        );
        expect(
          h.store.data['accounts']['fixture#random-legacy-slot']['reward'],
          isNull,
        );
        expect(
          h.store.data['accounts']['fixture#random-legacy-slot']['legacy'],
          isEmpty,
        );
        h.now = h.now.add(const Duration(days: 2));
        await h.rewards.claim(next);
        expect(h.hooks, hasLength(known ? 1 : 0));
        if (known) expect((h.reward['history'] as List).single['credit'], 12.5);
      },
    );
  }

  for (final known in [false, true]) {
    test(
      'canonical ${known ? 'receipt' : 'unknown'} survives native removal and new registration',
      () async {
        final h = await open();
        final first = h.key;
        final identity = h.identity(first);
        await h.control({'fail': !known});
        await h.rewards.claim(first);
        expect(h.hooks, hasLength(1));
        final originalAttempt = h.reward['attemptId'];
        await h.accounts.remove(first);
        final next = await h.addSlot('reauthorized');
        await h.control({});
        await h.rewards.claim(next);
        expect(h.hooks, hasLength(1));
        expect(h.reward['attemptId'], originalAttempt);
        expect(h.reward['status'], known ? 'claimed' : 'pending');
        expect((h.store.data['rewards'] as Map).keys, [identity]);
        final other = await h.addSlot('other-user', uid: 'other-official');
        await h.rewards.claim(other);
        expect(h.hooks, hasLength(2));
        expect(
          h.store.data['rewards'][identity]['status'],
          known ? 'claimed' : 'pending',
        );
        expect(h.store.data['rewards'][h.identity(other)]['status'], 'claimed');
      },
    );
  }

  test(
    'native slots for one official identity serialize across reward owners',
    () async {
      final h = await open();
      final first = h.key;
      final second = await h.addSlot('parallel');
      final owner = PluginRewards(h.accounts, now: () => h.now, timers: false);
      try {
        await Future.wait([h.rewards.claim(first), owner.claim(second)]);
        expect(h.hooks, hasLength(1));
        expect((h.store.data['rewards'] as Map), hasLength(1));
        for (final row in (h.store.data['accounts'] as Map).values) {
          expect(row['reward'], isNull);
        }
        final projection = h.accounts.accounts.first.facts['reward'];
        projection['status'] = 'changed snapshot';
        expect(h.store.data['rewards'][h.identity(first)]['status'], 'claimed');
      } finally {
        await owner.close();
      }
    },
  );

  test(
    'other UID, realm and provider evidence cannot block this identity',
    () async {
      final h = await open();
      final row = Map<String, dynamic>.from(h.store.data['accounts'][h.key]);
      await h.accounts.edit((data) {
        for (final field in ['uid', 'realm', 'provider']) {
          data['accounts']['old-$field'] = {
            ...row,
            field: 'different',
            'removed': true,
            'reward': {
              'status': 'pending',
              'attemptId': 'unknown-$field',
              'history': [],
            },
          };
        }
      });
      await h.rewards.claim(h.key);
      expect(h.hooks, hasLength(1));
      expect(h.reward['status'], 'claimed');
      for (final field in ['uid', 'realm', 'provider']) {
        expect(
          h.store.data['accounts']['old-$field']['reward']['status'],
          'pending',
        );
      }
      expect(
        pluginRewardIdentity('a', 'b', 'c'),
        isNot(pluginRewardIdentity('a', 'c', 'b')),
      );
    },
  );

  test(
    'migration keeps every unknown and known receipt across all slots',
    () async {
      final h = await open();
      final row = Map<String, dynamic>.from(h.store.data['accounts'][h.key]);
      await h.accounts.edit((data) {
        for (var i = 0; i < 2; i++) {
          data['accounts']['old-$i'] = {
            ...row,
            'removed': true,
            'reward': {
              'status': 'pending',
              'attemptId': 'unknown-$i',
              'scope': 'cycle-a',
              'uid': row['uid'],
              'realm': row['realm'],
              'history': [
                {
                  'status': 'claimed',
                  'credit': 12.5 + i,
                  'until': '2026-11-08T16:00:00Z',
                },
              ],
            },
          };
        }
      });
      await h.control({
        'status': {'outcome': 'done', 'scope': 'cycle-a'},
      });
      await h.rewards.claim(h.key);
      final encoded = jsonEncode(h.reward);
      for (final id in ['unknown-0', 'unknown-1'])
        expect(encoded, contains(id));
      for (final credit in [12.5, 13.5]) {
        expect(
          (h.reward['history'] as List).where((e) => e['credit'] == credit),
          hasLength(1),
        );
      }
      expect(h.reward['status'], 'pending');
      expect(h.hooks, isEmpty);
    },
  );

  test(
    'lost migration acknowledgement keeps removed-slot unknown durable',
    () async {
      final h = await open();
      final row = Map<String, dynamic>.from(h.store.data['accounts'][h.key]);
      await h.accounts.edit((data) {
        data['accounts']['old-random'] = {
          ...row,
          'removed': true,
          'reward': {
            'status': 'pending',
            'attemptId': 'lost-ack',
            'history': [],
          },
        };
      });
      final mirrorFacts = h.store.afterWrite;
      h.store.afterWrite = () async {
        throw StateError('commit acknowledgement lost');
      };
      await expectLater(h.rewards.claim(h.key), throwsStateError);
      expect(h.reward['attemptId'], 'lost-ack');
      expect(h.store.data['accounts']['old-random']['reward'], isNull);
      h.store.afterWrite = mirrorFacts;
      await h.rewards.claim(h.key);
      expect(h.hooks, isEmpty);
    },
  );

  test('ZCode uses its activity owner and never the native aggregate check-in hook', () async {
    final h = await open(provider: 'zcode');
    final zcode = _Zcode(h.accounts);
    await h.rewards.close();
    h.rewards = PluginRewards(h.accounts, zcode: zcode, timers: false);
    final priorUsage = h.accounts.accounts.single.queriedAt!;
    await h.rewards.claimAll();
    await h.rewards.refresh(h.key);
    expect(zcode.claims, 1);
    expect(zcode.refreshes, 1);
    expect(h.accounts.accounts.single.queriedAt, priorUsage);
    await h.rewards.refresh(h.key, includeUsage: true);
    expect(h.accounts.accounts.single.queriedAt!.isAfter(priorUsage), isTrue);
    expect(zcode.refreshes, 2);
    expect(h.hooks, isEmpty);
  });
}
