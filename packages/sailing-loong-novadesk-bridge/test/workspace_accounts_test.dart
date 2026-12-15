import 'desktop_test_app.dart';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/account_workspace_registry.dart';
import '../lib/compact_accounts_table.dart';
import '../lib/managed_app.dart';
import '../lib/workspace_accounts.dart';
import '../lib/claim_receipt.dart';

void main() {
  Future<void> openQuota(WidgetTester tester) async {
    final link = find.byKey(const Key('detail-quota'));
    await tester.ensureVisible(link);
    await tester.tap(link);
    await tester.pumpAndSettle();
  }

  Future<void> back(WidgetTester tester) async {
    await tester.tap(find.byKey(const Key('account-back')));
    await tester.pumpAndSettle();
  }

  testDesktopWidgets(
    'overview service recovery replaces the first-account prompt',
    (tester) async {
      final registry = AccountWorkspaceRegistry();
      addTearDown(registry.dispose);
      ManagedApp? selected;
      Widget overview({Widget? status}) => DesktopTestApp(
        home: Scaffold(
          body: WorkspaceOverviewPage(
            registry: registry,
            serviceStatus: status,
            onOpenApp: (app) => selected = app,
          ),
        ),
      );
      await tester.pumpWidget(overview(status: const Text('账号服务未能启动')));
      expect(find.text('账号服务未能启动'), findsOneWidget);
      expect(find.text('一键辅助签到（0）'), findsOneWidget);
      await tester.pumpWidget(overview());
      await tester.tap(find.text('添加账号'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('WorkBuddy'));
      await tester.pumpAndSettle();
      expect(selected, ManagedApp.workbuddy);
      expect(find.text('选择平台'), findsNothing);
    },
  );
  testDesktopWidgets(
    'add account passes the selected regional platform to the host',
    (tester) async {
      final registry = AccountWorkspaceRegistry();
      addTearDown(registry.dispose);
      ManagedApp? selected;
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: WorkspaceAccountsPage(
              registry: registry,
              onOpenApp: (app) => selected = app,
            ),
          ),
        ),
      );
      await tester.tap(find.text('添加账号'));
      await tester.pumpAndSettle();
      expect(selected, isNull);
      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      expect(selected, isNull);
      await tester.tap(find.text('添加账号'));
      await tester.pumpAndSettle();
      expect(find.text('Qoder CN'), findsNothing);
      expect(find.text('Qoder'), findsNothing);
      await tester.tap(find.text('MiniMax CN'));
      await tester.pumpAndSettle();
      expect(selected, ManagedApp.minimaxCn);
    },
  );
  testDesktopWidgets('account deep link reveals the exact paginated account', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1024, 600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final registry = AccountWorkspaceRegistry();
    final page = GlobalKey<WorkspaceAccountsPageState>();
    addTearDown(registry.dispose);
    var operations = 0;
    final source = Object();
    registry.publish(ManagedApp.minimaxCn, source, [
      for (var i = 0; i < 15; i++)
        AccountTableEntry(
          id: '$i',
          label: 'Account $i',
          identity: 'synthetic',
          balance: '60 积分',
          status: 'ready',
          details: Text('Details $i'),
          onActivate: () => operations++,
        ),
    ]);
    registry.publish(ManagedApp.minimax, Object(), const [
      AccountTableEntry(
        id: '14',
        label: 'Global 14',
        identity: 'synthetic',
        balance: '90 积分',
        status: 'ready',
        details: Text('Global details'),
      ),
    ]);
    await tester.pumpWidget(
      DesktopTestApp(
        home: Scaffold(
          body: WorkspaceAccountsPage(key: page, registry: registry),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('account-search')), 'missing');
    await tester.pumpAndSettle();
    expect(find.text('没有匹配的账号。'), findsOneWidget);
    expect(page.currentState!.revealAccount('minimaxCn/14'), isTrue);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('account-minimaxCn/14')), findsOneWidget);
    expect(find.text('Account 0'), findsNothing);
    final target = tester.getRect(find.byKey(const Key('account-minimaxCn/14')));
    expect(target.top, greaterThanOrEqualTo(0));
    expect(target.bottom, lessThanOrEqualTo(600));
    expect(operations, 0);
    await tester.tap(find.byKey(const Key('account-minimaxCn/14')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('account-detail-page')), findsOneWidget);
    await openQuota(tester);
    expect(find.text('Details 14'), findsOneWidget);
    expect(find.text('Global details'), findsNothing);
    await back(tester);
    await back(tester);
    expect(page.currentState!.revealAccount('minimaxCn/0'), isTrue);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('account-minimaxCn/0')), findsOneWidget);
    expect(find.text('Account 14'), findsNothing);
    registry.publish(ManagedApp.minimaxCn, source, []);
    await tester.pumpAndSettle();
    expect(page.currentState!.revealAccount('minimaxCn/14'), isFalse);
    expect(operations, 0);
    expect(tester.takeException(), isNull);
  });
  testDesktopWidgets('overview makes every attention account reachable', (
    tester,
  ) async {
    final registry = AccountWorkspaceRegistry();
    addTearDown(registry.dispose);
    var operations = 0;
    registry.publish(ManagedApp.zcode, Object(), [
      for (var index = 1; index <= 6; index++)
        AccountTableEntry(
          id: '$index',
          label: 'Account $index',
          identity: 'synthetic-$index',
          balance: '880 积分',
          status: '需要重新授权后核对官方额度',
          statusLabel: '需要重新授权',
          attention: AccountAttention.actionRequired,
          resolution: (label: '重新授权', run: () => operations++),
          onActivate: () => operations++,
          details: Text('Details $index'),
        ),
    ]);
    await tester.pumpWidget(
      DesktopTestApp(
        home: Scaffold(
          body: WorkspaceOverviewPage(registry: registry, onOpenApp: (_) {}),
        ),
      ),
    );
    expect(operations, 0);
    expect(find.byKey(const Key('home-task-zcode/1')), findsOneWidget);
    await tester.tap(find.text('重新授权').first);
    await tester.pumpAndSettle();
    expect(operations, 1);
    expect(find.textContaining('Account 6'), findsNothing);
    final showAll = find.byKey(const Key('overview-all-attention'));
    await tester.ensureVisible(showAll);
    await tester.tap(showAll);
    await tester.pumpAndSettle();
    expect(find.textContaining('Account 6'), findsOneWidget);
    await tester.ensureVisible(find.textContaining('Account 6'));
    await tester.tap(find.textContaining('Account 6'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('account-detail-page')), findsOneWidget);
    await openQuota(tester);
    expect(find.text('Details 6'), findsOneWidget);
    expect(operations, 1);
    expect(tester.takeException(), isNull);
  });

  testDesktopWidgets(
    'credit calendar retains a known expiry when the remaining amount is unknown',
    (tester) async {
      final registry = AccountWorkspaceRegistry();
      addTearDown(registry.dispose);
      final tomorrow = DateTime.now()
          .copyWith(hour: 12, minute: 0)
          .add(const Duration(days: 1));
      final unknown = (at: tomorrow, amount: null);
      final later = (
        at: tomorrow.add(const Duration(days: 1)),
        amount: '48.5 credits',
      );
      registry.publish(ManagedApp.zcode, Object(), [
        AccountTableEntry(
          id: 'expiry',
          label: 'Known date',
          identity: 'synthetic',
          balance: '未知',
          status: 'ready',
          expiryAt: tomorrow,
          expiryBatches: [unknown, later],
          expiryModels: {
            unknown: [],
            later: ['glm-5.3'],
          },
          expiryDetails: const Text('Owner expiry details'),
          details: const Text('Details'),
        ),
      ]);
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(body: WorkspaceCreditsPage(registry: registry)),
        ),
      );
      expect(tester.takeException(), isNull);
      expect(find.textContaining('Known date'), findsNWidgets(2));
      await tester.tap(find.byKey(const Key('expiry-day-1')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Known date'), findsOneWidget);
      expect(find.textContaining('额度未知'), findsOneWidget);
      await tester.tap(find.text('查看批次'));
      await tester.pumpAndSettle();
      expect(find.text('Owner expiry details'), findsOneWidget);
      expect(find.text('暂无可核实的已开放模型'), findsOneWidget);
      expect(find.textContaining('glm-5.3'), findsNothing);
      await tester.tap(find.byKey(const Key('account-back')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('expiry-day-2')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('查看可用模型'));
      await tester.pumpAndSettle();
      expect(find.textContaining('glm-5.3'), findsOneWidget);
      expect(find.text('暂无可核实的已开放模型'), findsNothing);
    },
  );
  testDesktopWidgets(
    'only the owner can supply a pending verification action',
    (tester) async {
      final registry = AccountWorkspaceRegistry();
      addTearDown(registry.dispose);
      final source = Object();
      var checks = 0;
      void publish({required bool available}) => registry.publish(
        ManagedApp.minimaxCn,
        source,
        [
          AccountTableEntry(
            id: 'pending',
            label: '待确认账号',
            identity: '',
            balance: '—',
            status: '领取回执未确认',
            attention: AccountAttention.awaitingVerification,
            resolution: available ? (label: '核验结果', run: () => checks++) : null,
            details: const Text('只读详情'),
          ),
        ],
      );
      publish(available: false);
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: WorkspaceOverviewPage(registry: registry, onOpenApp: (_) {}),
          ),
        ),
      );
      expect(find.text('核验结果'), findsNothing);
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('home-task-minimaxCn/pending')),
          matching: find.text('领取回执未确认'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('account-detail-page')), findsOneWidget);
      await openQuota(tester);
      expect(find.text('只读详情'), findsOneWidget);
      await back(tester);
      await back(tester);
      publish(available: true);
      await tester.pumpAndSettle();
      expect(checks, 0);
      await tester.tap(find.text('核验结果'));
      await tester.pumpAndSettle();
      expect(checks, 1);
    },
  );
  testDesktopWidgets(
    'aggregate rows follow owner presentation and isolate identical regional IDs',
    (tester) async {
      final registry = AccountWorkspaceRegistry();
      final source = ValueNotifier('880 积分');
      var operations = 0;
      addTearDown(registry.dispose);
      addTearDown(source.dispose);
      Widget platform(ManagedApp app, String label) => AccountPresentationScope(
        app: app,
        registry: registry,
        child: ValueListenableBuilder<String>(
          valueListenable: source,
          builder: (context, balance, _) => CompactAccountsTable(
            entries: [
              AccountTableEntry(
                id: 'same-id',
                label: label,
                identity: 'synthetic',
                balance: balance,
                status: 'ready',
                onActivate: () => operations++,
                details: const Text('Details'),
              ),
            ],
          ),
        ),
      );
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: Stack(
              children: [
                Offstage(child: platform(ManagedApp.minimaxCn, 'CN account')),
                Offstage(child: platform(ManagedApp.minimax, 'Global account')),
                WorkspaceAccountsPage(registry: registry),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('account-minimaxCn/same-id')), findsOneWidget);
      expect(find.byKey(const Key('account-minimax/same-id')), findsOneWidget);
      expect(find.text('880 积分'), findsNWidgets(2));
      source.value = '940 积分';
      await tester.pumpAndSettle();
      expect(find.text('880 积分'), findsNothing);
      expect(find.text('940 积分'), findsNWidgets(2));
      expect(operations, 0);
      await tester.tap(find.byKey(const Key('account-minimaxCn/same-id')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('account-detail-page')), findsOneWidget);
      await openQuota(tester);
      expect(find.text('Details'), findsOneWidget);
      expect(operations, 0);
      await back(tester);
      await back(tester);
    },
  );
  testDesktopWidgets(
    'activity only shows confirmed receipts, with unknown amounts still unknown',
    (tester) async {
      final registry = AccountWorkspaceRegistry();
      addTearDown(registry.dispose);
      registry.publish(ManagedApp.zcode, Object(), const [
        AccountTableEntry(
          id: 'unknown',
          label: 'Pending',
          identity: 'synthetic',
          balance: '500000000 token',
          status: 'pending',
          attention: AccountAttention.awaitingVerification,
          details: Text('Pending details'),
        ),
        AccountTableEntry(
          id: 'confirmed',
          label: 'Confirmed',
          identity: 'synthetic',
          balance: '500000000 token',
          status: 'ready',
          receipt: ClaimReceipt(),
          details: Text('Confirmed details'),
        ),
      ]);
      final page = GlobalKey<WorkspaceActivityPageState>();
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: WorkspaceActivityPage(key: page, registry: registry),
          ),
        ),
      );
      await tester.tap(find.text('全部账号及原因'));
      await tester.pumpAndSettle();
      expect(find.text('Pending'), findsOneWidget);
      expect(find.text('Confirmed'), findsOneWidget);
      expect(find.text('本次可处理'), findsOneWidget);
      await tester.tap(find.text('领取记录'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Confirmed'), findsOneWidget);
      expect(find.textContaining('金额未知'), findsOneWidget);
      expect(find.textContaining('500000000'), findsNothing);
      expect(find.textContaining('Pending'), findsNothing);
      await tester.tap(find.text('Confirmed'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('account-detail-page')), findsOneWidget);
      expect(find.text('领取记录'), findsOneWidget);
      expect(find.textContaining('金额未知'), findsOneWidget);
      expect(find.textContaining('500000000'), findsNothing);
      await back(tester);
      expect(find.text('Confirmed'), findsOneWidget);
      await tester.tap(find.text('本次可处理'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Pending'), findsOneWidget);
      expect(find.textContaining('Confirmed'), findsNothing);
      page.currentState!.showReceipts();
      await tester.pumpAndSettle();
      expect(find.text('Pending'), findsNothing);
      expect(find.text('Confirmed'), findsOneWidget);
    },
  );
}
