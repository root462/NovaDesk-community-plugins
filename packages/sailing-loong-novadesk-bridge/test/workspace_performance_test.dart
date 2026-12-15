// Repeatable UI workload with local, synthetic snapshots. Run using flutter test.
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/app_sidebar.dart';
import '../lib/credit_expiry_history.dart';
import '../lib/novadesk_usage.dart';
import '../lib/main.dart';
import '../lib/model_connection.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_application.dart';
import '../lib/plugin_model_catalog.dart';
import '../lib/plugin_rewards.dart';

import 'model_workspace_fixture.dart';
import 'desktop_test_app.dart';

class _Accounts extends WorkspaceFixtureAccounts {
  int reads = 0, historyReads = 0;
  @override
  List<PluginAccount> get accounts {
    reads++;
    return super.accounts;
  }

  @override
  List<AccountExpiryRecord> get expiryHistory {
    historyReads++;
    return super.expiryHistory;
  }

  @override
  String? get localZcodeDevice => null;
  @override
  Set<String> get enabledProviders => providers.keys.toSet();

  _Accounts() {
    final now = DateTime.now();
    accounts.clear();
    for (final app in ManagedApp.values) {
      for (final p in app.nativeProviders) {
        providers[p] = {'checkin': true};
        for (int i = 0; i < 7; i++) {
          final id = '$p-$i';
          accounts.add(
            PluginAccount(
              key: id,
              active: true,
              queriedAt: now,
              facts: {
                'provider': p,
                'realm': app.regionCode,
                'uid': id,
                'registrationId': id,
                'label': '测试账号 $i',
              },
              models: [
                for (final name in [
                  'deepseek-flash',
                  'MiniMax-M3',
                  'glm-5.3-flash',
                  'deepseek-v4.1-flash-1017',
                ])
                  {'id': name},
              ],
              usage: {
                'balance': 500,
                'unit': 'credits',
                'windows': [
                  {
                    'balance': 500,
                    'unit': 'credits',
                    'runsOutAt': now
                        .add(Duration(days: i + 1))
                        .toIso8601String(),
                    'runsOut': 100,
                  },
                ],
              },
            ),
          );
          for (int d = 1; d <= 7; d++) {
            expiryHistory.add((
              provider: p,
              account: id,
              batch: CreditExpiryEvidence(
                now.subtract(Duration(days: d)),
                'credits',
                sourceId: id,
                issued: 500,
                unused: 50,
              ),
            ));
          }
        }
      }
    }
  }
}

class _Models extends WorkspaceFixtureModels {
  _Models(super.accounts);
  late final List<PluginModel> _snapshot = super.catalog;
  @override
  List<PluginModel> get catalog => _snapshot;
}

class _Usage extends NovaDeskUsage {
  _Usage(List<PluginAccount> accounts) {
    for (final d in dates) {
      final calls = [
        for (int i = 0; i < 1500; i++)
          LedgerCall(
            d.add(Duration(seconds: i)),
            'deepseek-flash',
            accounts[i % accounts.length].key,
            'auto',
            100,
            10,
            true,
            '已完成',
            null,
            'claude-code',
          ),
      ];
      const total = CallTotals(1500, 0, 150000, 15000);
      _data[d] = UsageDay(
        d,
        DateTime.now(),
        total,
        [
          for (int i = 0; i < 24; i++)
            (
              at: d.add(Duration(hours: i)),
              totals: i == 0 ? total : const CallTotals(0, 0, 0, 0),
            ),
        ],
        [],
        calls: calls,
        detailsComplete: true,
      );
    }
  }
  final _data = <DateTime, UsageDay>{};
  @override
  UsageDay? day(DateTime date) => _data[date];
  void publish() => notifyListeners();
}

class _App implements PluginApplication {
  @override
  final _Accounts accounts = _Accounts();
  @override
  late final _Models models = _Models(accounts);
  @override
  late final _Usage usage = _Usage(accounts.accounts);
  @override
  late final rewards = PluginRewards(accounts, timers: false);
  @override
  late final connection = ModelConnection(models, '/synthetic/bridge');
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
  void dispose() {
    usage.dispose();
    connection.dispose();
    rewards.close();
    models.dispose();
    accounts.dispose();
  }
}

void main() {
  testDesktopWidgets(
    'navigation, usage updates, account notifications and search',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(1080, 748);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final app = _App();
      addTearDown(app.dispose);
      final accounts = app.accounts;
      int builds = 0;
      final before = debugOnRebuildDirtyWidget;
      debugOnRebuildDirtyWidget = (element, old) {
        builds++;
      };
      addTearDown(() => debugOnRebuildDirtyWidget = before);
      Future<void> measure(
        String name,
        int n,
        Future<void> Function(int) action,
      ) async {
        accounts.reads = accounts.historyReads = builds = 0;
        final us = <int>[];
        for (int i = 0; i < n; i++) {
          final watch = Stopwatch()..start();
          await action(i);
          await tester.pumpAndSettle();
          us.add(watch.elapsedMicroseconds);
          expect(tester.takeException(), isNull);
        }
        // Assert the amount of work, not a wall-clock threshold that depends
        // on machine speed or on other jobs sharing this runner.
        if (const {
          'navigate',
          'search',
          'details',
          'model-switch',
          'home-ledger',
        }.contains(name)) {
          expect(accounts.reads, 0, reason: name);
          expect(accounts.historyReads, 0, reason: name);
        }
        us.sort();
        String percentile(double p) =>
            (us[((n - 1) * p).round()] / 1000).toStringAsFixed(1);
        debugPrint(
          'PERF $name n=$n p50=${percentile(.5)} p95=${percentile(.95)} max=${percentile(1)} widgets=$builds accounts=${accounts.reads} history=${accounts.historyReads}',
        );
      }

      await measure(
        'first',
        1,
        (_) async => tester.pumpWidget(AccountToolApp(application: app)),
      );
      final navigation = tester.state<AppWorkspaceState>(
        find.byType(AppWorkspace),
      );
      Future<void> go(int i) async =>
          navigation.selectSection(WorkspaceSection.values[(i + 1) % 8]);
      await measure('warmup', 8, go);
      await measure('navigate', 24, go);
      await measure('home-ledger', 4, (_) async => app.usage.publish());
      await measure(
        'home-accounts',
        4,
        (_) async => accounts.publishSnapshot(),
      );
      navigation.selectSection(WorkspaceSection.accounts);
      await tester.pumpAndSettle();
      await measure(
        'search',
        8,
        (i) async => tester.enterText(
          find.byType(EditableText).first,
          i.isEven ? 'min' : '',
        ),
      );
      await measure(
        'detail-first',
        6,
        (i) async => navigation.selectApp(ManagedApp.values[i % 6]),
      );
      await measure(
        'details',
        12,
        (i) async => navigation.selectApp(ManagedApp.values[i % 6]),
      );
      await measure(
        'model-switch',
        8,
        (i) async =>
            navigation.selectModel(i.isEven ? 'auto' : 'deepseek-flash'),
      );
      expect(accounts.refreshes, 0);
    },
  );
}
