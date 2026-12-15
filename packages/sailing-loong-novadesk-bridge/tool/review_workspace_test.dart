// Render normal Flutter routes with isolated accounts. No supplier request is sent.
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart';

import '../lib/app_sidebar.dart';
import '../lib/main.dart';
import '../lib/ui_preferences.dart';
import '../test/desktop_test_app.dart';
import '../lib/novadesk_usage.dart';
import '../lib/credit_expiry_history.dart';
import '../lib/model_connection.dart';
import '../lib/model_coverage_matrix.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_application.dart';
import '../lib/plugin_model_service.dart';
import '../lib/plugin_rewards.dart';
import '../lib/reward_notice.dart';
import '../lib/workspace_rows.dart';
import '../test/model_workspace_fixture.dart';
import '../test/memory_account_store.dart';

class _Accounts extends WorkspaceFixtureAccounts {
  @override
  Set<String> get enabledProviders => providers.keys.toSet();
  @override
  String? get localZcodeDevice => null;
  @override
  Future<void> setZcodeGiftOnly(PluginAccount account, bool value) async {
    account.facts['zcodeGiftOnly'] = value;
    notifyListeners();
  }
}

class _Ledger extends NovaDeskUsage {
  _Ledger() {
    final entries = [
      for (var i = 0; i < 20; i++)
        LedgerCall(
          dates[(6 - i % 7)].add(Duration(hours: 9, minutes: i)),
          i < 12
              ? 'deepseek-flash'
              : i < 18
              ? 'MiniMax-M3'
              : '',
          i < 9
              ? 'work-a'
              : i < 11
              ? 'trae-a'
              : i == 11
              ? ''
              : i < 18
              ? 'mini-a'
              : 'trae-b',
          'loongpass/auto',
          195,
          59,
          true,
          i == 19 ? '最终失败' : '已完成',
          null,
          'claude-code',
        ),
    ];
    for (final date in dates) {
      final rows = entries.where((c) => usageDate(c.at) == date).toList();
      snapshots[date] = UsageDay(
        date,
        DateTime.now(),
        CallTotals(
          rows.length,
          rows.where((r) => r.status == '最终失败').length,
          rows.fold(0, (n, r) => n + r.input),
          rows.fold(0, (n, r) => n + r.output),
        ),
        [
          for (var h = 0; h < 24; h++)
            (
              at: date.add(Duration(hours: h)),
              totals: CallTotals(
                h == 9 ? rows.length : 0,
                h == 9 ? rows.where((r) => r.status == '最终失败').length : 0,
                h == 9 ? rows.length * 195 : 0,
                h == 9 ? rows.length * 59 : 0,
              ),
            ),
        ],
        [],
        calls: rows,
        detailsComplete: true,
      );
    }
  }
  final snapshots = <DateTime, UsageDay>{};
  @override
  UsageDay? day(DateTime date) => snapshots[date];
}

class _ReviewApplication implements PluginApplication {
  @override
  final accounts = _Accounts();
  @override
  late final models = PluginModelService(
    accounts: accounts,
    store: MemoryAccountStore('workspace-review'),
    port: 0,
  );
  @override
  late final rewards = PluginRewards(accounts, timers: false);
  @override
  late final connection = ModelConnection(models, '/synthetic/bridge');
  @override
  final usage = _Ledger();
  @override
  Future<String> activateWorkBuddy(String key) async => 'fixture';
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
  Future<void> prepare() async {
    final now = DateTime.now();
    accounts.accounts.clear();
    void add(
      String p,
      String id,
      String label,
      List<String> ids,
      num balance, {
      String state = 'inactive',
      bool active = true,
      bool gift = false,
      int? expires,
      num? next,
    }) {
      accounts.providers[p] = {
        'checkin': true,
      };
      accounts.accounts.add(
        PluginAccount(
          key: id,
          active: active,
          facts: {
            'provider': p,
            'uid': 'sample-$id',
            'realm': 'cn',
            'registrationId': 'registration-$id',
            'label': label,
            if (p == 'workbuddy')
              'contacts': {
                'email': '${id}@example.com',
                if (id == 'work-b') 'phone': '138****0002',
              },
            'zcodeGiftOnly': gift,
            'reward': {
              'status': state,
              if (state == 'done') ...{
                'credit': 30,
                'unit': '积分',
                'until': now.add(const Duration(days: 1)).toIso8601String(),
              },
            },
          },
          models: [
            for (final m in ids) {'id': m, 'apiId': m},
          ],
          usage: {
            if (p == 'workbuddy') 'balance': balance,
            if (p == 'workbuddy') 'unit': 'credits',
            'plan': p == 'zcode' ? 'Start Plan · 个人 Plan' : '日常套餐',
            'windows': [
              {
                'name': '可用余额',
                'balance': balance,
                'unit': p == 'workbuddy' ? 'credits' : '积分',
                if (expires != null) ...{
                  'runsOut': next,
                  'runsOutAt': now
                      .add(Duration(days: expires))
                      .toIso8601String(),
                },
              },
            ],
          },
          queriedAt: now,
        ),
      );
    }

    add(
      'workbuddy',
      'work-a',
      '工作主号',
      ['deepseek-flash'],
      1860.5,
      expires: 12,
      next: 500,
    );
    add('workbuddy', 'work-b', '个人账号', ['deepseek-flash'], 500, state: 'done');
    add(
      'workbuddy',
      'work-expired',
      '项目备用',
      [],
      0,
      active: false,
      state: 'authorization_required',
    );
    for (final (name, days, issued, lost) in [
      ('工作主号', 4, 400, 150),
      ('个人账号', 2, 600, 100),
    ]) {
      accounts.expiryHistory.add((
        provider: 'workbuddy',
        account: name,
        batch: CreditExpiryEvidence(
          now.subtract(Duration(days: days)),
          'credits',
          issued: issued,
          unused: lost,
        ),
      ));
    }
    add('trae-cn', 'trae-a', '项目用号', ['deepseek-flash'], 180, state: 'pending');
    add(
      'trae-cn',
      'trae-b',
      '旧项目号',
      ['deepseek-flash'],
      90,
      active: false,
      state: 'authorization_required',
    );
    add(
      'minimax-code',
      'mini-a',
      '个人创作',
      ['MiniMax-M3'],
      240,
      state: 'claimable',
      expires: 3,
      next: 60,
    );
    for (final (id, name) in [('z-main', '智谱主号'), ('z-backup', '智谱备用')])
      add(
        'zcode',
        id,
        name,
        ['glm-5.3-flash-Trial', 'glm-5.3-flash', 'glm-5.3'],
        150,
        gift: id == 'z-backup',
      );
    await models.start();
    for (final a in accounts.accounts.where(
      (a) => a.active && a.key != 'work-b' && a.models.isNotEmpty,
    ))
      await models.enable(a.key, true);
    for (final m in models.catalog.where((m) => m.official))
      await models.setModelPublished(m.id, true);
    await models.setAppGiftOnly(true);
  }

  @override
  Future<void> close() async {
    connection.dispose();
    await rewards.close();
    await models.close();
    usage.dispose();
    accounts.dispose();
  }
}

void main() {
  setUpAll(() async {
    for (final f in {
      FTypeface.defaultFontFamily:
          'packages/forui/assets/fonts/inter/Inter.ttf',
      'SourceHanSansSC': 'assets/fonts/SourceHanSansSC-VF.ttf',
      'packages/forui_lucide/ForuiLucideIcons':
          'packages/forui_lucide/assets/lucide.ttf',
    }.entries) {
      await (FontLoader(f.key)..addFont(rootBundle.load(f.value))).load();
    }
  });
  for (final (view, size) in [
    ('desktop', const Size(1080, 748)),
    ('narrow', const Size(706, 600)),
    ('small', const Size(480, 520)),
    ('narrow-dark', const Size(390, 790)),
    ('dark', const Size(1080, 748)),
  ]) {
    testDesktopWidgets('review approved workspace $view', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = size;
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final application = _ReviewApplication();
      await application.prepare();
      final prefs = UiPreferences()..rememberItem(account: 'workbuddy/work-a');
      if (view.endsWith('dark')) prefs.setTheme(ThemeMode.dark);
      final boundary = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: boundary,
          child: AccountToolApp(
            application: application,
            preferences: prefs,
            invitations: {},
          ),
        ),
      );
      Future<void> frame() async {
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 300));
        await tester.pump();
      }

      await frame();
      await tester.runAsync(() async {
        final ctx = tester.element(find.byType(AccountToolApp));
        await Future.wait([
          precacheImage(const AssetImage('assets/branding/loongpass.png'), ctx),
          for (final app in ManagedApp.values)
            precacheImage(AssetImage(app.iconAsset), ctx),
        ]);
      });
      await frame();
      Future<void> capture(String name) async {
        expect(tester.takeException(), isNull);
        final path = Platform.environment['LOONGPASS_PREVIEW_DIR'];
        if (path == null) return;
        await tester.runAsync(() async {
          final dir = Directory(path);
          await dir.create(recursive: true);
          final image =
              await (boundary.currentContext!.findRenderObject()
                      as RenderRepaintBoundary)
                  .toImage();
          try {
            final bytes = await image.toByteData(
              format: ui.ImageByteFormat.png,
            );
            await File('${dir.path}/$view-$name.png')
                .writeAsBytes(bytes!.buffer.asUint8List());
          } finally {
            image.dispose();
          }
        });
      }

      for (final section in WorkspaceSection.values) {
        final nav = find.byKey(ValueKey('nav-${section.name}'));
        expect(nav.hitTestable(), findsOneWidget);
        await tester.tap(nav);
        await frame();
        await capture(section.name);
        if (section == WorkspaceSection.usage && size.width == 1080) {
          final edge = tester.getRect(find.byType(WorkspaceFigures)).right;
          final measure = find.byWidgetPredicate(
            (w) => w is FSelect && w.hint == '分布指标',
          );
          expect(tester.getRect(measure).right, closeTo(edge, 1));
          expect(
            tester.getRect(find.text('本范围共 20 次请求')).right,
            closeTo(edge, 1),
          );
        }
        for (final root in WorkspaceSection.values)
          expect(
            find.byKey(ValueKey('nav-${root.name}')).hitTestable(),
            findsOneWidget,
          );
      }
      Future<void> click(Finder target) async {
        await tester.ensureVisible(target);
        await frame();
        expect(target.hitTestable(), findsOneWidget);
        await tester.tap(target);
        await frame();
      }

      Finder nav(String key) => find.byKey(ValueKey('nav-$key'));
      Future<void> go(String key) async {
        final menu = find.byKey(const Key('compact-workspace-menu'));
        if (nav(key).evaluate().isEmpty &&
            menu.hitTestable().evaluate().isNotEmpty)
          await click(menu);
        await click(nav(key));
      }

      await go('models');
      await click(find.byKey(const Key('model-nav-deepseek-flash')));
      int supply() => application.models.catalog
          .singleWhere((m) => m.id == 'deepseek-flash')
          .availableAccounts;
      expect(supply(), 2);
      await capture('model-source');
      await click(find.text('WorkBuddy · 国内版'));
      await capture('app-models');
      await click(find.textContaining('账号（').first);
      await capture('app-home');
      await click(find.byKey(const ValueKey('app-settings-workbuddy')));
      await click(find.text('停止此应用提供'));
      await click(find.text('保存应用范围'));
      expect(supply(), 1);
      expect(application.usage.modelCallCountLabel('deepseek-flash'), '12 次');
      await click(find.text('返回账号列表'));
      expect(find.text('可用模型（0）'), findsOneWidget);
      expect(find.text('管理此账号的模型'), findsNothing);
      await capture('app-accounts');
      await click(find.byKey(const ValueKey('app-metric-utilization')));
      expect(find.text('1,000 Credits'), findsOneWidget);
      expect(find.text('750 Credits'), findsOneWidget);
      expect(find.text('250 Credits'), findsOneWidget);
      await capture('app-quota');
      await click(find.text('关闭').last);
      await click(find.byKey(const ValueKey('app-settings-workbuddy')));
      await click(find.text('开放应用模型'));
      await click(find.text('保存应用范围'));
      expect(supply(), 2);
      await go('models');
      await click(find.text('账号覆盖'));
      await capture('account-coverage');
      if (size.width == 1080) {
        final provider = find.byWidgetPredicate(
          (w) => w is FSelect && w.hint == '应用与地区',
        );
        expect(
          tester.getRect(provider).right,
          closeTo(tester.getRect(find.byType(ModelCoverageMatrix)).right, 1),
        );
      }
      await go('accounts');
      await click(find.byKey(const ValueKey('app-zcode')));
      await click(find.byKey(const ValueKey('app-settings-zcode')));
      await capture('zcode-settings');
      await click(find.text('不开放').first);
      await click(find.text('按时段开放').last);
      await capture('zcode-personal-hours');
      await click(find.text('保存'));
      expect(find.textContaining('所选开放时间'), findsOneWidget);
      await capture('zcode-impact');
      await click(find.text('确认开放'));
      expect(application.models.giftOnlyForApp('zcode'), isFalse);
      final settingsList = find
          .ancestor(
            of: find.text('按时段开放').first,
            matching: find.byType(ListView),
          )
          .first;
      await tester.drag(settingsList, const Offset(0, 900));
      await frame();
      await capture('zcode-hours-saved');
      expect(
        application.models.catalog
            .singleWhere((m) => m.id == 'glm-5.3')
            .availableAccounts,
        1,
      );
      final pageScroll = find
          .descendant(
            of: find.byKey(const ValueKey('page-zcode')),
            matching: find.byType(Scrollable),
          )
          .first;
      if (find.text('返回账号列表').evaluate().isEmpty)
        await tester.drag(pageScroll, const Offset(0, 2400));
      await frame();
      await click(find.text('返回账号列表'));
      await capture('zcode-accounts');
      final saved = find.byKey(const ValueKey('account-z-backup'));
      await click(find.descendant(of: saved, matching: find.text('智谱备用')));
      await click(find.text('模型权限').first);
      expect(find.text('应用 / ZCode / 智谱备用'), findsOneWidget);
      await capture('account-models');
      await click(find.text('账号详情').first);
      await click(find.text('此账号的调用用量'));
      expect(find.text('本范围共 0 次请求'), findsOneWidget);
      await click(find.text('智谱备用 ×'));
      await go('activity');
      final tip = find.descendant(
        of: find.byKey(const ValueKey('reward-batch-action')),
        matching: find.byIcon(FLucideIcons.triangleAlert),
      );
      await click(tip);
      await tester.pump(const Duration(milliseconds: 210));
      expect(find.text(RewardNotice.message), findsWidgets);
      await capture('reward-notice');
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await frame();
      await go('usage');
      await click(find.bySemanticsLabel('deepseek-flash 用量分布'));
      expect(find.text('本范围共 12 次请求'), findsOneWidget);
      await capture('model-usage');
      await tester.pumpWidget(const SizedBox.shrink());
      await frame();
      await application.close();
      prefs.dispose();
    });
  }
}
