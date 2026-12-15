import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:forui/forui.dart';

import '../lib/personal_plan_schedule.dart';
import '../lib/personal_plan_schedule_field.dart';
import '../lib/managed_app.dart';
import '../lib/plugin_model_service.dart';
import '../lib/workspace_applications.dart';
import 'desktop_test_app.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';

void main() {
  testDesktopWidgets(
    'ZCode account summary opens hours and displays the Start Plan restriction',
    (tester) async {
      final accounts = WorkspaceFixtureAccounts();
      final service = PluginModelService(
        accounts: accounts,
        store: MemoryAccountStore('zcode-ui'),
        now: () => DateTime.utc(2026, 12, 4, 5),
      );
      await service.start();
      var tab = ApplicationTab.accounts;
      try {
        await tester.pumpWidget(
          DesktopTestApp(
            home: StatefulBuilder(
              builder: (context, setState) => ListenableBuilder(
                listenable: service,
                builder: (context, _) => ApplicationDetail(
                  app: ManagedApp.zcode,
                  tab: tab,
                  onTab: (next) => setState(() => tab = next),
                  accountPanel: const SizedBox.shrink(),
                  add: () {},
                  openModel: (_) {},
                  models: service,
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.byKey(const ValueKey('app-settings-zcode')));
        await tester.pumpAndSettle();
        expect(find.textContaining('仅限官方 ZCode 客户端'), findsOneWidget);
        await tester.tap(find.text('全天开放'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('按时段开放').last);
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('保存'));
        await tester.tap(find.text('保存'));
        await tester.pumpAndSettle();
        expect(service.personalPlanSchedule?.mode, PersonalPlanMode.daily);
        await tester.drag(find.byType(ListView).first, const Offset(0, 700));
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('返回账号列表'));
        await tester.tap(find.text('返回账号列表'));
        await tester.pumpAndSettle();
        expect(find.textContaining('21:00 开放'), findsOneWidget);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await service.close();
        accounts.dispose();
      }
    },
  );

  testDesktopWidgets(
    'choose night hours, save once, then reopen and close the plan',
    (tester) async {
      var stored = const PersonalPlanSchedule.closed();
      var saves = 0;
      Widget editor() => DesktopTestApp(
        home: Center(
          child: SizedBox(
            width: 310,
            child: PersonalPlanScheduleField(
              schedule: stored,
              onSave: (value) async {
                stored = value;
                saves++;
              },
            ),
          ),
        ),
      );
      await tester.pumpWidget(editor());
      expect(find.byType(FTimeField), findsNothing);
      await tester.tap(find.text('不开放'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('按时段开放').last);
      await tester.pumpAndSettle();
      expect(find.text('开始时间'), findsOneWidget);
      expect(find.text('次日结束时间'), findsOneWidget);
      expect(saves, 0);
      final times = find.byWidgetPredicate((widget) => widget is FTimeField);
      await tester.enterText(
        find.descendant(of: times.last, matching: find.byType(EditableText)),
        '07:15',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(saves, 0);
      await tester.tap(find.text('确认开放'));
      await tester.pumpAndSettle();
      expect(saves, 1);
      expect(stored.startMinute, 1260);
      expect(stored.endMinute, 435);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpWidget(editor());
      expect(find.text('按时段开放'), findsOneWidget);
      await tester.tap(find.text('按时段开放'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('不开放').last);
      await tester.pumpAndSettle();
      expect(find.text('开始时间'), findsNothing);
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(stored.mode, PersonalPlanMode.closed);
      expect(saves, 2);
    },
  );
}
