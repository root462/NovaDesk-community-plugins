import '../lib/app_theme.dart';
import 'desktop_test_app.dart';

import 'package:forui/forui.dart';
import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/services.dart';

import '../lib/compact_accounts_table.dart';
import '../lib/credit_summary.dart';
import '../lib/claim_receipt.dart';
import '../lib/ui_preferences.dart';

void main() {
  testDesktopWidgets(
    'attention deep link clears previous filters and opens a full page at the chosen expiry batch',
    (tester) async {
      final key = GlobalKey<CompactAccountsTableState>();
      final expiry = DateTime.now().add(const Duration(days: 2));
      final entries = [
        for (final attention in AccountAttention.values)
          AccountTableEntry(
            id: attention.name,
            label: attention.name,
            identity: 'fixture',
            status: attention.name,
            balance: '0 credits',
            attention: attention,
            expiryAt: expiry,
            expiringAmount: '1.25 tokens',
            details: const Text('官方身份明细'),
          ).inApp('qoder', 'Qoder · 海外版'),
      ];
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: CompactAccountsTable(key: key, entries: entries),
            ),
          ),
        ),
      );
      await tester.enterText(
        find.byKey(const Key('account-search')),
        'missing',
      );
      key.currentState!.showActionRequired();
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('account-qoder/awaitingVerification')),
        findsNothing,
      );
      await tester.tap(find.byKey(const Key('expiry-qoder/actionRequired')));
      await tester.pumpAndSettle();
      final detail = find.byKey(const Key('account-detail-page'));
      expect(
        tester.getSize(detail).width,
        tester.view.physicalSize.width / tester.view.devicePixelRatio,
      );
      expect(
        find.descendant(of: detail, matching: find.text('1.25 tokens')),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const Key('account-back')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('account-qoder/awaitingVerification')),
        findsNothing,
      );
      await tester.tap(find.byKey(const Key('account-qoder/actionRequired')));
      await tester.pumpAndSettle();
      expect(find.text('0 credits'), findsOneWidget);
      await tester.tap(find.byKey(const Key('detail-quota')));
      await tester.pumpAndSettle();
      expect(find.text('官方身份明细'), findsOneWidget);
    },
  );
  testDesktopWidgets(
    'narrow account rows label the values without horizontal scrolling',
    (tester) async {
      await tester.runAsync(() async {
        final inter = FontLoader(FTypeface.defaultFontFamily)
          ..addFont(
            rootBundle.load('packages/forui/assets/fonts/inter/Inter.ttf'),
          );
        final sourceHan = FontLoader('SourceHanSansSC')
          ..addFont(rootBundle.load('assets/fonts/SourceHanSansSC-VF.ttf'));
        await Future.wait([inter.load(), sourceHan.load()]);
      });
      tester.view.physicalSize = const Size(560, 700);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final today = DateTime.now();
      final expiry = DateTime(today.year, today.month, today.day + 2, 18, 45);
      final confirmedAt = DateTime(2026, 11, 13, 9, 30);
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: CompactAccountsTable(
                entries: [
                  AccountTableEntry(
                    id: 'one',
                    label: 'Synthetic account',
                    identity: 'account@example.test',
                    balance: '3899.96 credits',
                    status: '已保存',
                    details: const Text('明细'),
                    credits: CreditSummary(3899.96, 3800, confirmedAt, [
                      CreditExpiry(expiry, 99.96),
                    ]),
                    receipt: ClaimReceipt(
                      amount: 100,
                      confirmedAt: confirmedAt,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('可用余额').hitTestable(), findsOneWidget);
      expect(find.text('3,899.96 credits').hitTestable(), findsOneWidget);
      expect(find.byKey(const Key('account-table-scroll')), findsNothing);
      await tester.tap(find.byKey(const Key('account-one')));
      await tester.pumpAndSettle();
      expect(find.textContaining('18:45'), findsOneWidget);
      expect(find.textContaining(RegExp(r'09:30$')), findsOneWidget);
      expect(find.textContaining('09:30 查询'), findsOneWidget);
      expect(find.text('99.96 积分'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testDesktopWidgets(
    'table headers sort in both directions and restore the default order',
    (tester) async {
      var operations = 0;
      final now = DateTime.now();
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: CompactAccountsTable(
              entries: [
                for (final record in [('Gamma', 3), ('Alpha', 1), ('Beta', 0)])
                  AccountTableEntry(
                    id: record.$1,
                    label: record.$1,
                    identity: record.$1,
                    balance: '3899.96 credits',
                    expiringAmount: '99.96 credits',
                    expiryAt: record.$2 == 0
                        ? null
                        : now.add(Duration(days: record.$2)),
                    receipt: record.$2 == 0
                        ? null
                        : ClaimReceipt(
                            confirmedAt: now.subtract(
                              Duration(days: record.$2),
                            ),
                          ),
                    status: '已保存',
                    onOpenDetails: () => operations++,
                    details: const Text('Details'),
                  ),
              ],
            ),
          ),
        ),
      );
      List<String> order() => tester
          .widgetList<Container>(
            find.byWidgetPredicate(
              (w) =>
                  w is Container &&
                  w.key is ValueKey<String> &&
                  (w.key as ValueKey<String>).value.startsWith('row-'),
            ),
          )
          .map((w) => (w.key! as ValueKey<String>).value)
          .toList();
      Future<void> sort(String label) async {
        await tester.tap(find.byKey(const Key('account-sort')));
        await tester.pumpAndSettle();
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
      }

      await sort('名称升序');
      expect(order(), ['row-Alpha', 'row-Beta', 'row-Gamma']);
      await sort('名称降序');
      expect(order(), ['row-Gamma', 'row-Beta', 'row-Alpha']);
      await sort('默认排序');
      expect(order(), ['row-Gamma', 'row-Alpha', 'row-Beta']);
      await sort('最近到期优先');
      expect(order(), ['row-Alpha', 'row-Gamma', 'row-Beta']);
      await sort('最晚到期优先');
      expect(order(), ['row-Gamma', 'row-Alpha', 'row-Beta']);
      await sort('最早领取优先');
      expect(order(), ['row-Gamma', 'row-Alpha', 'row-Beta']);
      await sort('最近领取优先');
      expect(order(), ['row-Alpha', 'row-Gamma', 'row-Beta']);
      expect(find.text('3,899.96 credits'), findsNWidgets(3));
      expect(find.text('99.96 credits'), findsNWidgets(2));
      expect(operations, 0);
      expect(tester.takeException(), isNull);
    },
  );

  testDesktopWidgets(
    'desktop widths and enlarged text preserve column geometry',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      for (final width in [800.0, 1024.0, 1280.0]) {
        for (final scale in [1.0, 2.0]) {
          tester.view.physicalSize = Size(width, 700);
          await tester.pumpWidget(
            DesktopTestApp(
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(context)
                    .copyWith(textScaler: TextScaler.linear(scale)),
                child: child!,
              ),
              home: const Scaffold(
                body: SingleChildScrollView(
                  child: Padding(
                    padding: EdgeInsets.symmetric(horizontal: 40),
                    child: CompactAccountsTable(
                      entries: [
                        AccountTableEntry(
                          id: 'layout',
                          label: 'a.long.account.address@example.test',
                          identity: 'synthetic',
                          sourceLabel: 'WorkBuddy 国内版',
                          balance: '3899.96 credits',
                          status: '额度查询未完成',
                          attention: AccountAttention.awaitingVerification,
                          details: Text('Details'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          expect(find.text('3,899.96 credits').hitTestable(), findsOneWidget);
          expect(find.text('额度查询未完成').hitTestable(), findsOneWidget);
          expect(
            tester.takeException(),
            isNull,
            reason: '$width at scale $scale',
          );
        }
      }
    },
  );

  Future<void> expiryRows(WidgetTester tester, Brightness brightness) async {
    final now = DateTime.now();
    await tester.pumpWidget(
      DesktopTestApp(
        theme: loongPassTheme(brightness),
        home: Scaffold(
          body: CompactAccountsTable(
            entries: [
              for (final entry in {'near': 2, 'later': 14}.entries)
                AccountTableEntry(
                  id: entry.key,
                  label: entry.key,
                  identity: 'synthetic-${entry.key}',
                  balance: '1000 积分',
                  status: '已保存',
                  details: const Text('账号详情'),
                  credits: CreditSummary(1000, 0, now, [
                    CreditExpiry(now.add(Duration(days: entry.value)), 1000),
                  ]),
                ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testDesktopWidgets(
    'account and expiry buttons retain visible hover and keyboard focus',
    (tester) async {
      await expiryRows(tester, Brightness.light);
      final balance = find.byKey(const Key('account-near'));
      expect(balance, findsOneWidget);
      expect(
        tester.widget(find.byKey(const Key('expiry-near'))),
        isA<FButton>(),
      );
      List<Decoration> decorations() => tester
          .widgetList<DecoratedBox>(
            find.descendant(of: balance, matching: find.byType(DecoratedBox)),
          )
          .map((box) => box.decoration)
          .toList();
      final before = decorations();
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer(location: Offset.zero);
      await mouse.moveTo(tester.getCenter(balance));
      await tester.pumpAndSettle();
      expect(decorations(), isNot(equals(before)));
      await mouse.moveTo(Offset.zero);
      await mouse.removePointer();
      await tester.pumpAndSettle();
      bool focused() => tester
          .widget<FFocusedOutline>(
            find
                .descendant(of: balance, matching: find.byType(FFocusedOutline))
                .first,
          )
          .focused;
      for (var index = 0; index < 16 && !focused(); index++) {
        await tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await tester.pumpAndSettle();
      }
      expect(focused(), isTrue);
      expect(tester.takeException(), isNull);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );

  testDesktopWidgets(
    'near expiry has a readable reminder without an error state in both themes',
    (tester) async {
      for (final brightness in Brightness.values) {
        await expiryRows(tester, brightness);
        for (final id in ['near', 'later']) {
          final expiry = find.byKey(ValueKey('expiry-$id'));
          expect(expiry.hitTestable(), findsOneWidget);
          expect(
            find.descendant(of: expiry, matching: find.text('1,000 积分')),
            findsOneWidget,
          );
        }
        await tester.tap(find.byKey(const Key('account-filter')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('7 天内到期'));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('expiry-near')), findsOneWidget);
        expect(find.byKey(const Key('expiry-later')), findsNothing);
        await tester.pumpWidget(const SizedBox());
        expect(tester.takeException(), isNull);
      }
    },
  );

  testDesktopWidgets(
    'favorites survive table recreation and unmatched search offers reset',
    (tester) async {
      final preferences = UiPreferences();
      addTearDown(preferences.dispose);
      Widget page() => UiPreferencesScope(
        preferences: preferences,
        child: DesktopTestApp(
          home: Scaffold(
            body: CompactAccountsTable(
              entries: const [
                AccountTableEntry(
                  id: 'saved',
                  label: 'Saved account',
                  identity: 'synthetic',
                  balance: '880 积分',
                  status: 'ready',
                  details: Text('Details'),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpWidget(page());
      await tester.tap(find.bySemanticsLabel('收藏账号'));
      await tester.pumpAndSettle();
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(page());
      expect(find.bySemanticsLabel('取消收藏'), findsOneWidget);
      await tester.tap(find.byKey(const Key('account-favorites')));
      await tester.pumpAndSettle();
      expect(find.text('Saved account'), findsOneWidget);
      await tester.enterText(
        find.byKey(const Key('account-search')),
        'no match',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('清除搜索和筛选'));
      await tester.pumpAndSettle();
      expect(find.text('Saved account'), findsOneWidget);
    },
  );
  testDesktopWidgets(
    'expired snapshot batches cannot hide the next future expiry from filtering',
    (tester) async {
      final now = DateTime.now();
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: CompactAccountsTable(
              entries: [
                AccountTableEntry(
                  id: 'mixed',
                  label: 'Mixed batches',
                  identity: 'synthetic',
                  balance: '300 积分',
                  status: 'ready',
                  details: const Text('Details'),
                  credits: CreditSummary(
                    300,
                    0,
                    now.subtract(const Duration(days: 2)),
                    [
                      CreditExpiry(now.subtract(const Duration(days: 1)), 100),
                      CreditExpiry(now.add(const Duration(days: 1)), 200),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.byKey(const Key('account-filter')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('7 天内到期'));
      await tester.pumpAndSettle();
      expect(find.text('Mixed batches'), findsOneWidget);
      expect(find.textContaining('200 积分'), findsOneWidget);
      expect(find.textContaining('100 积分'), findsNothing);
      await tester.tap(find.byKey(const Key('expiry-mixed')));
      await tester.pumpAndSettle();
      expect(find.textContaining('200 积分'), findsWidgets);
      expect(find.textContaining('100 积分'), findsNothing);
    },
  );
  testDesktopWidgets(
    'open details follows owner messages and values without reopening',
    (tester) async {
      final rows = ValueNotifier<List<AccountTableEntry>>([]);
      addTearDown(rows.dispose);
      AccountTableEntry row(String? notice) => AccountTableEntry(
        id: 'one',
        label: 'Test account',
        identity: 'synthetic',
        balance: '12 积分',
        status: 'ready',
        notice: notice,
        details: Text(notice == null ? '原明细' : '更新后的明细'),
      );
      rows.value = [row(null)];
      await tester.pumpWidget(
        DesktopTestApp(
          home: Scaffold(
            body: ValueListenableBuilder<List<AccountTableEntry>>(
              valueListenable: rows,
              builder: (context, value, _) =>
                  CompactAccountsTable(entries: value),
            ),
          ),
        ),
      );
      await tester.tap(find.byKey(const Key('account-one')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('detail-quota')));
      await tester.pumpAndSettle();
      rows.value = [row('查询失败，请重试')];
      await tester.pumpAndSettle();
      expect(find.text('查询失败，请重试'), findsOneWidget);
      expect(find.text('更新后的明细'), findsOneWidget);
      expect(find.text('原明细'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.tap(find.byKey(const Key('account-back')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('account-back')));
      await tester.pumpAndSettle();
    },
  );
  Future<void> mount(WidgetTester tester, {VoidCallback? activate}) async {
    tester.view.physicalSize = const Size(1024, 768);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      DesktopTestApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: CompactAccountsTable(
              entries: [
                for (var i = 1; i <= 20; i++)
                  AccountTableEntry(
                    id: '$i',
                    label: '账号 $i',
                    identity: 'user$i@example.test',
                    balance: '$i 积分',
                    status: '等待检查',
                    credits: i == 20
                        ? CreditSummary(880, 260, DateTime(2026, 11, 6), [
                            CreditExpiry(
                              DateTime.now().add(const Duration(days: 1)),
                              120,
                            ),
                            CreditExpiry(
                              DateTime.now().add(const Duration(days: 2)),
                              200,
                            ),
                            CreditExpiry(
                              DateTime.now().add(const Duration(days: 3)),
                              300,
                            ),
                          ])
                        : null,
                    onActivate: activate,
                    details: const Text('账号详情内容'),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testDesktopWidgets('Escape restores focus to the filtered source account', (
    tester,
  ) async {
    await mount(tester);
    const entry = Key('account-2');
    await tester.enterText(find.byKey(const Key('account-search')), 'user2@');
    await tester.pumpAndSettle();
    bool atEntry() =>
        FocusManager.instance.primaryFocus?.context
            ?.findAncestorWidgetOfExactType<FButton>()
            ?.key ==
        entry;
    for (var i = 0; i < 20 && !atEntry(); i++) {
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.pumpAndSettle();
    }
    expect(atEntry(), isTrue);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('account-detail-page')), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.byKey(entry).hitTestable(), findsOneWidget);
    expect(find.text('user2@'), findsOneWidget);
    expect(atEntry(), isTrue);
  }, variant: TargetPlatformVariant({TargetPlatform.macOS}));

  testDesktopWidgets(
    'keyboard users can reveal and activate the switch without a mouse',
    (tester) async {
      var switched = false;
      await mount(tester, activate: () => switched = true);
      final target = find.byKey(const Key('activate-1'));
      expect(target.hitTestable(), findsOneWidget);
      for (var i = 0; i < 24 && !switched; i++) {
        await tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await tester.pumpAndSettle();
        final focus = FocusManager.instance.primaryFocus;
        if (focus?.context?.findAncestorWidgetOfExactType<FButton>()?.key ==
            const Key('activate-1')) {
          await tester.sendKeyEvent(LogicalKeyboardKey.enter);
          await tester.pumpAndSettle();
        }
      }
      expect(switched, isTrue);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );

  testDesktopWidgets(
    'narrow rows expose all fields and page-size changes reset to the first page',
    (tester) async {
      await mount(tester);
      await tester.ensureVisible(findTooltip('下一页'));
      await tester.pumpAndSettle();
      await tester.tap(findTooltip('下一页'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('account-page-size')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('account-page-size')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('5 条 / 页').last);
      await tester.pumpAndSettle();
      expect(find.text('账号 1'), findsOneWidget);
      expect(find.text('账号 6'), findsNothing);
      await tester.ensureVisible(find.byKey(const Key('account-search')));
      tester.view.physicalSize = const Size(400, 768);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.byKey(const Key('account-table-scroll')), findsNothing);
      expect(find.text('可用余额'), findsOneWidget);
      expect(find.text('5 积分'), findsOneWidget);
      expect(find.text('最近领取时间'), findsNothing);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );

  testDesktopWidgets(
    'search sees off-page accounts and paging never activates them',
    (tester) async {
      var switches = 0;
      await mount(tester, activate: () => switches++);
      expect(find.text('账号 1'), findsOneWidget);
      expect(find.text('账号 11'), findsNothing);
      await tester.ensureVisible(findTooltip('下一页'));
      await tester.pumpAndSettle();
      await tester.tap(findTooltip('下一页'));
      await tester.pumpAndSettle();
      expect(find.text('账号 11'), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('account-search')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('account-search')),
        'user20@',
      );
      await tester.pumpAndSettle();
      expect(find.text('账号 20'), findsOneWidget);
      expect(find.text('账号 11'), findsNothing);
      expect(find.textContaining('120 积分'), findsOneWidget);
      await tester.tap(find.byKey(const Key('expiry-20')));
      await tester.pumpAndSettle();
      expect(find.textContaining('200 积分'), findsOneWidget);
      expect(find.textContaining('300 积分'), findsOneWidget);
      expect(find.textContaining('260 积分'), findsOneWidget);
      expect(switches, 0);
      expect(tester.takeException(), isNull);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );

  testDesktopWidgets(
    'switch stays discoverable without hover and acts on its own row',
    (tester) async {
      var switches = 0;
      await mount(tester, activate: () => switches++);
      final target = find.byKey(const Key('activate-1'));
      expect(target.hitTestable(), findsOneWidget);
      await tester.tap(target);
      await tester.pumpAndSettle();
      expect(switches, 1);
      expect(target.hitTestable(), findsOneWidget);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );
}
