import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/account_table_entry.dart';
import '../lib/account_workspace_registry.dart';
import '../lib/credit_expiry_history.dart';
import '../lib/managed_app.dart';
import '../lib/workspace_applications.dart';
import 'desktop_test_app.dart';
import 'model_workspace_fixture.dart';

void main() {
  late ModelWorkspaceFixture app;
  late AccountWorkspaceRegistry registry;
  late List<Object> actions;

  setUp(() {
    app = ModelWorkspaceFixture();
    registry = AccountWorkspaceRegistry();
    actions = [];
    final now = DateTime.now();
    final at = DateTime(now.year, now.month, now.day + 1, 13, 25);
    app.accounts.accounts
      ..removeRange(2, 14)
      ..first.usage!['windows'] = [
        {
          'balance': 7511.1900003,
          'unit': 'credits',
          'runsOut': 384.5300002,
          'runsOutAt': at.toIso8601String(),
        },
      ]
      ..[1].usage!['windows'] = [
        {
          'balance': 60,
          'unit': 'credits',
          'runsOut': 12,
          'runsOutAt': at.add(const Duration(hours: 1)).toIso8601String(),
        },
      ];
    app.accounts.expiryHistory.add((
      provider: 'minimax-code',
      account: '日常账号 1',
      batch: CreditExpiryEvidence(
        now.subtract(const Duration(days: 1)),
        'credits',
        issued: 50,
        unused: 50,
      ),
    ));
    app.accounts.providers['minimax-code-global'] = {'checkin': true};
    registry.publish(ManagedApp.codex, app, [
      AccountTableEntry(
        id: 'local',
        label: '本机测试账号',
        identity: 'workspace',
        status: '本机登录记录',
        balance: '未提供',
        details: const SizedBox(),
        plan: 'Plus',
        highlightStatus: true,
        onActivate: () => actions.add('unexpected switch'),
      ),
    ]);
  });
  tearDown(() {
    registry.dispose();
    app.dispose();
  });

  Future<void> render(
    WidgetTester tester,
    double width, {
    double scale = 1,
  }) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = Size(width, 1050);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      DesktopTestApp(
        builder: (ctx, child) => MediaQuery(
          data: MediaQuery.of(ctx)
              .copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: WorkspaceApplications(
          registry: registry,
          models: app.models,
          rewards: app.rewards,
          open: (a, t) => actions.add((a, t)),
          add: () => actions.add('pick'),
          allAccounts: () => actions.add('all'),
          addForApp: actions.add,
          openAccount: (a) => actions.add(a.key),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Finder row(String app) => find.byKey(ValueKey('application-row-$app'));
  Finder within(String app, String value) => find.descendant(
    of: row(app),
    matching: find.text(value, findRichText: true),
  );

  testDesktopWidgets(
    'each region gets its own row, current totals and live metric dialogs',
    (tester) async {
      await render(tester, 900);
      expect(find.text('最近到期'), findsOneWidget);
      final search = tester.getCenter(find.byType(EditableText));
      for (final control in [find.textContaining('仅看已添加'), find.text('全部账号')]) {
        expect(tester.getCenter(control).dy, closeTo(search.dy, 4));
      }
      expect(
        tester.getRect(row('minimaxCn')).bottom,
        lessThanOrEqualTo(tester.getRect(row('minimax')).top),
      );
      for (final text in [
        '2 个账号',
        '7,571.19 Credits',
        '384.53 Credits',
        '0%',
      ]) {
        expect(within('minimaxCn', text), findsOneWidget);
      }
      expect(
        find.descendant(
          of: find.byKey(const Key('minimaxCn-metric-expiry')),
          matching: find.textContaining('13:25'),
        ),
        findsOneWidget,
      );
      expect(within('minimax', '48 Credits'), findsOneWidget);
      expect(within('minimax', '辅助签到（1）'), findsOneWidget);
      expect(find.textContaining('本机登录记录 · 本机测试账号 · Plus'), findsOneWidget);
      expect(find.byKey(const Key('codex-metric-balance')), findsNothing);
      expect(within('codex', '切换到此账号'), findsNothing);
      for (final (metric, expected) in [
        ('expiry', '12 Credits'),
        ('utilization', '同批发放'),
        ('balance', '7,511.19 Credits'),
      ]) {
        await tester.tap(find.byKey(ValueKey('minimaxCn-metric-$metric')));
        await tester.pumpAndSettle();
        expect(find.text('MiniMax 额度明细'), findsOneWidget);
        expect(find.text(expected), findsOneWidget);
        if (metric == 'balance') {
          app.accounts.accounts.first.usage!['windows'][0]['balance'] = 20;
          app.accounts.publishSnapshot();
          await tester.pumpAndSettle();
          expect(find.text('20 Credits'), findsOneWidget);
          await tester.tap(find.text('日常账号 1'));
        } else {
          Navigator.of(tester.element(find.text('MiniMax 额度明细'))).pop();
        }
        await tester.pumpAndSettle();
      }
      expect(within('minimaxCn', '80 Credits'), findsOneWidget);
      expect(actions, ['saved-0']);
      expect(app.accounts.refreshes, 0);
      expect(tester.takeException(), isNull);
    },
  );

  testDesktopWidgets('additional channels offer sign-in without check-in', (
    tester,
  ) async {
    await render(tester, 830);
    expect(find.textContaining('全部应用'), findsNothing);
    for (final app in ManagedApp.values) {
      expect(row(app.name), findsOneWidget);
    }
    for (final entry in {
      'cloudflare': 'Workers AI',
      'inkstone': '端砚',
    }.entries) {
      await tester.enterText(find.byType(EditableText), entry.value);
      await tester.pumpAndSettle();
      expect(row(entry.key), findsOneWidget);
      expect(find.textContaining('辅助签到'), findsNothing);
      await tester.tap(within(entry.key, '添加首个账号'));
      await tester.pumpAndSettle();
    }
    expect(actions, [ManagedApp.cloudflare, ManagedApp.inkstone]);
    expect(app.accounts.refreshes, 0);
    expect(tester.takeException(), isNull);
  });

  testDesktopWidgets(
    'account, model, settings and add shortcuts stay scoped through search',
    (tester) async {
      await render(tester, 830);
      for (final part in ['open', 'accounts', 'models', 'settings']) {
        await tester.tap(find.byKey(ValueKey('application-$part-minimax')));
        await tester.pumpAndSettle();
      }
      expect(find.text('添加账号'), findsOneWidget);
      await tester.tap(find.byKey(const Key('application-add-minimaxCn')));
      await tester.pumpAndSettle();
      await tester.tap(within('loomy', '添加首个账号'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(EditableText), '海外');
      await tester.pumpAndSettle();
      expect(row('minimaxCn'), findsNothing);
      expect(row('minimax'), findsOneWidget);
      expect(actions, [
        (ManagedApp.minimax, ApplicationTab.accounts),
        (ManagedApp.minimax, ApplicationTab.accounts),
        (ManagedApp.minimax, ApplicationTab.models),
        (ManagedApp.minimax, ApplicationTab.settings),
        ManagedApp.minimaxCn,
        ManagedApp.loomy,
      ]);
      expect(app.accounts.refreshes, 0);
      expect(tester.takeException(), isNull);
    },
  );

  testDesktopWidgets(
    'the optional saved-app filter and region search work together',
    (tester) async {
      await render(tester, 830);
      final filter = find.textContaining('仅看已添加');
      await tester.tap(filter);
      await tester.pumpAndSettle();
      expect(row('minimaxCn'), findsOneWidget);
      expect(row('codex'), findsOneWidget);
      expect(row('loomy'), findsNothing);
      await tester.enterText(find.byType(EditableText), '国内');
      await tester.pumpAndSettle();
      expect(row('minimaxCn'), findsOneWidget);
      expect(row('minimax'), findsNothing);
      expect(row('loomy'), findsNothing);
      await tester.tap(filter);
      await tester.pumpAndSettle();
      expect(row('loomy'), findsOneWidget);
      expect(row('minimax'), findsNothing);
      expect(actions, isEmpty);
      expect(app.accounts.refreshes, 0);
    },
  );

  testDesktopWidgets(
    'switching among saved logins opens the list before choosing a target',
    (tester) async {
      final local = registry.entriesFor(ManagedApp.codex).single;
      registry.publish(ManagedApp.codex, app, [
        local,
        AccountTableEntry(
          id: 'other',
          label: '另一个账号',
          identity: 'another',
          status: '已保存',
          balance: '未提供',
          details: const SizedBox(),
          onActivate: () => actions.add('unexpected switch'),
        ),
      ]);
      await render(tester, 900);
      await tester.tap(within('codex', '选择客户端账号'));
      await tester.pumpAndSettle();
      expect(actions, [(ManagedApp.codex, ApplicationTab.accounts)]);
    },
  );

  for (final (width, scale) in [(490.0, 1.0), (320.0, 1.35)]) {
    testDesktopWidgets(
      'narrow app rows keep values and actions at $width / $scale',
      (tester) async {
        await render(tester, width, scale: scale);
        expect(within('minimaxCn', '384.53 Credits'), findsOneWidget);
        expect(within('minimaxCn', '0%'), findsOneWidget);
        final settings = find.byKey(const Key('application-settings-minimax'));
        await tester.ensureVisible(settings);
        await tester.pumpAndSettle();
        await tester.tap(settings);
        await tester.pumpAndSettle();
        expect(actions.single, (ManagedApp.minimax, ApplicationTab.settings));
        expect(tester.takeException(), isNull);
      },
    );
  }
}
