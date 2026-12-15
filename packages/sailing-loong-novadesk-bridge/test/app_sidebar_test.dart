import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../lib/app_sidebar.dart';
import '../lib/ui_preferences.dart';
import 'desktop_test_app.dart';

void main() {
  Future<void> mount(
    WidgetTester tester, {
    UiPreferences? preferences,
    double width = 1024,
    double height = 900,
    double textScale = 1,
    Set<ManagedApp>? enabledApps,
    bool enterAccounts = true,
  }) async {
    tester.view.physicalSize = Size(width, height);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      DesktopTestApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        home: Scaffold(
          body: AppWorkspace(
            preferences: preferences,
            modelIds: ['auto', for (var i = 0; i < 125; i++) 'sample-model-$i'],
            enabledApps: enabledApps,
            sections: const {
              WorkspaceSection.overview: Text('Overview'),
              WorkspaceSection.accounts: Text('All accounts'),
              WorkspaceSection.models: Text('NovaDesk models'),
              WorkspaceSection.activity: Text('Recent claims'),
              WorkspaceSection.credits: Text('Credits'),
              WorkspaceSection.usage: Text('Usage'),
              WorkspaceSection.connection: Text('Connection'),
            },
            pages: const {
              ManagedApp.zcode: Text('ZCode content'),
              ManagedApp.minimax: TextField(key: Key('draft')),
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    if (enterAccounts) {
      await tester.tap(find.byKey(const Key('nav-accounts')));
      await tester.pumpAndSettle();
    }
  }

  for (final size in [
    const Size(320, 480),
    const Size(480, 520),
    const Size(706, 600),
    const Size(1024, 748),
  ]) {
    testDesktopWidgets(
      'both child lists stay inline and all eight main destinations remain available at $size',
      (tester) async {
        final prefs = UiPreferences();
        addTearDown(prefs.dispose);
        await mount(
          tester,
          width: size.width,
          height: size.height,
          enterAccounts: false,
          preferences: prefs,
        );
        Finder root(WorkspaceSection s) =>
            find.byKey(ValueKey('nav-${s.name}'));
        final body = find.byKey(const ValueKey('workspace-body'));
        final width = tester.getSize(body).width;
        expect(find.text('Overview'), findsOneWidget);
        expect(find.byType(Drawer), findsNothing);
        for (final group in [
          WorkspaceSection.accounts,
          WorkspaceSection.models,
        ]) {
          await tester.tap(root(group));
          await tester.pumpAndSettle();
          expect(prefs.appsExpanded, group == WorkspaceSection.accounts);
          expect(prefs.modelsExpanded, group == WorkspaceSection.models);
          final list = group == WorkspaceSection.accounts
              ? find.byKey(const PageStorageKey('account-app-scroll'))
              : find.byKey(const PageStorageKey('model-list'));
          final rect = tester.getRect(list);
          expect(
            rect.top,
            greaterThanOrEqualTo(tester.getRect(root(group)).bottom - 2),
          );
          expect(
            rect.right,
            lessThanOrEqualTo(
              tester.getRect(find.byKey(const Key('app-sidebar'))).right,
            ),
          );
          final roots = {
            for (final s in WorkspaceSection.values) s: tester.getRect(root(s)),
          };
          expect(tester.getSize(body).width, width);
          await tester.drag(list, Offset(0, -rect.height * 2));
          await tester.pumpAndSettle();
          for (final s in WorkspaceSection.values) {
            expect(root(s).hitTestable(), findsOneWidget, reason: s.label);
            expect(tester.getRect(root(s)), roots[s]);
            final text = find.descendant(
              of: root(s),
              matching: find.text(s.label),
            );
            final icon = find
                .descendant(of: root(s), matching: find.byType(Icon))
                .first;
            expect(
              tester.getCenter(text).dx,
              greaterThan(tester.getCenter(icon).dx),
            );
          }
          expect(tester.takeException(), isNull);
        }
        await tester.tap(find.byKey(const Key('disclose-模型')));
        await tester.pumpAndSettle();
        expect(prefs.modelsExpanded, isFalse);
        expect(find.text('NovaDesk models'), findsOneWidget);
      },
    );
  }

  testDesktopWidgets(
    'only the Applications heading opens the directory in either layout',
    (tester) async {
      await mount(tester, enabledApps: {ManagedApp.minimax});
      expect(find.text('全部应用'), findsNothing);
      final shortcut = find.byKey(const Key('app-minimax'));
      await tester.tap(shortcut);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('disclose-应用')));
      await tester.pumpAndSettle();
      expect(shortcut, findsNothing);
      expect(find.byKey(const Key('draft')), findsOneWidget);
      await tester.tap(find.byKey(const Key('nav-accounts')));
      await tester.pumpAndSettle();
      expect(find.text('All accounts'), findsOneWidget);
      await tester.tap(shortcut);
      await tester.pumpAndSettle();
      tester.view.physicalSize = const Size(480, 650);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('compact-app-menu')));
      await tester.pumpAndSettle();
      expect(find.text('全部应用'), findsNothing);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('compact-workspace-menu')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('nav-accounts')));
      await tester.pumpAndSettle();
      expect(find.text('All accounts'), findsOneWidget);
    },
  );

  testDesktopWidgets(
    'application navigation exposes buttons to the macOS accessibility bridge',
    (tester) async {
      final semantics = tester.ensureSemantics();
      try {
        await mount(tester);
        final app = find.bySemanticsLabel(RegExp(r'^WorkBuddy ·'));
        final before = tester.getSemantics(app).getSemanticsData();
        expect(before.flagsCollection.isTextField, isFalse);
        expect(before.flagsCollection.isButton, isTrue);
        tester.semantics.tap(find.semantics.byLabel(before.label));
        await tester.pumpAndSettle();
        expect(find.text('WorkBuddy 尚未接入'), findsOneWidget);
        final after = tester.getSemantics(app).getSemanticsData();
        expect(after.flagsCollection.isTextField, isFalse);
        expect(after.flagsCollection.isButton, isTrue);
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    },
  );

  Future<void> order(WidgetTester tester) async {
    await tester.tap(find.byKey(const Key('nav-settings')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('应用排序'));
    await tester.pumpAndSettle();
  }

  testDesktopWidgets(
    'older compact preference still opens full navigation and preserves a draft on resize',
    (tester) async {
      final prefs = UiPreferences(read: () async => '{"collapsed":true}');
      addTearDown(prefs.dispose);
      await prefs.load();
      await mount(tester, preferences: prefs);
      await tester.tap(find.byKey(const Key('app-minimax')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('draft')), 'keep draft');
      await tester.tap(find.byKey(const Key('nav-models')));
      await tester.pumpAndSettle();
      tester.view.physicalSize = const Size(480, 600);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('nav-accounts')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('app-minimax')));
      await tester.pumpAndSettle();
      expect(find.text('keep draft'), findsOneWidget);
      expect(find.byKey(const Key('toggle-sidebar')), findsNothing);
      await tester.tap(find.byKey(const Key('compact-workspace-menu')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('nav-models')));
      await tester.pumpAndSettle();
      expect(find.text('NovaDesk models'), findsOneWidget);
    },
  );

  testDesktopWidgets(
    'platform drag sorting stays available in settings and persists',
    (tester) async {
      String? stored;
      final prefs = UiPreferences(write: (value) async => stored = value);
      addTearDown(prefs.dispose);
      await mount(tester, preferences: prefs);
      await order(tester);
      final source = tester.getCenter(
        find.descendant(
          of: find.byKey(const Key('app-order')),
          matching: find.byKey(const Key('app-minimax')),
        ),
      );
      final target = tester.getCenter(
        find.descendant(
          of: find.byKey(const Key('app-order')),
          matching: find.byKey(const Key('app-zcode')),
        ),
      );
      final gesture = await tester.startGesture(
        source,
        kind: PointerDeviceKind.mouse,
      );
      await gesture.moveBy(const Offset(0, -24));
      await tester.pump(const Duration(milliseconds: 100));
      await gesture.moveTo(Offset(source.dx, target.dy + 4));
      await tester.pump(const Duration(milliseconds: 500));
      await gesture.up();
      await tester.pumpAndSettle();
      await prefs.saved;
      expect(prefs.appOrder.first, ManagedApp.minimax);
      final restored = UiPreferences(read: () async => stored);
      addTearDown(restored.dispose);
      await restored.load();
      expect(restored.appOrder.first, ManagedApp.minimax);
      await tester.ensureVisible(find.text('恢复默认应用顺序'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('恢复默认应用顺序'));
      await tester.pumpAndSettle();
      expect(prefs.appOrder.first, ManagedApp.zcode);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );

  testDesktopWidgets('platform sorting clicks do not navigate', (tester) async {
    await mount(tester);
    await order(tester);
    final item = find.descendant(
      of: find.byKey(const Key('app-order')),
      matching: find.byKey(const Key('app-minimax')),
    );
    await tester.tap(item);
    await tester.pumpAndSettle();
    expect(find.text('应用排序'), findsOneWidget);
    expect(find.byKey(const Key('draft')), findsNothing);
  });

  testDesktopWidgets('keyboard can reorder platforms without navigating away', (
    tester,
  ) async {
    final prefs = UiPreferences();
    addTearDown(prefs.dispose);
    await mount(tester, preferences: prefs);
    await order(tester);
    final item = find.descendant(
      of: find.descendant(
        of: find.byKey(const Key('app-order')),
        matching: find.byKey(const Key('app-minimax')),
      ),
      matching: find.byType(Text),
    );
    Focus.of(tester.element(item.first)).requestFocus();
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
    await tester.pumpAndSettle();
    expect(prefs.appOrder[1], ManagedApp.minimax);
    expect(find.text('应用排序'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testDesktopWidgets(
    'hiding the active app returns to all and showing it preserves its draft',
    (tester) async {
      final preferences = UiPreferences();
      addTearDown(preferences.dispose);
      await mount(tester, preferences: preferences);
      await tester.tap(find.byKey(const Key('app-minimax')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('draft')), 'keep draft');
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer(
        location: tester.getCenter(find.byKey(const Key('app-minimax'))),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('hide-minimax')));
      await tester.pumpAndSettle();
      expect(find.text('All accounts'), findsOneWidget);
      expect(find.byKey(const Key('app-minimax')), findsNothing);
      expect(preferences.isAppVisible(ManagedApp.minimax), isFalse);
      await tester.tap(find.byKey(const Key('show-apps')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('show-minimax')));
      await tester.pumpAndSettle();
      expect(preferences.isAppVisible(ManagedApp.minimax), isTrue);
      expect(find.text('All accounts'), findsOneWidget);
      await tester.tap(find.byKey(const Key('app-minimax')));
      await tester.pumpAndSettle();
      expect(find.text('keep draft'), findsOneWidget);
      await mouse.removePointer();
    },
  );

  testDesktopWidgets(
    'dragging visible apps respects hidden entries and keeps the selected page',
    (tester) async {
      String? stored;
      final preferences = UiPreferences(write: (value) async => stored = value);
      addTearDown(preferences.dispose);
      preferences.setAppVisible(ManagedApp.minimaxCn, false);
      await mount(tester, preferences: preferences);
      await tester.tap(find.byKey(const Key('app-minimax')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('draft')),
        'persist through drag',
      );
      final hover = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await hover.addPointer(
        location: tester.getCenter(find.byKey(const Key('app-minimax'))),
      );
      await tester.pumpAndSettle();
      final source = tester.getCenter(find.byKey(const Key('drag-minimax')));
      final target = tester.getCenter(find.byKey(const Key('app-zcode')));
      final gesture = await tester.startGesture(
        source,
        kind: PointerDeviceKind.mouse,
      );
      await gesture.moveBy(const Offset(0, -24));
      await tester.pump(const Duration(milliseconds: 100));
      await gesture.moveTo(Offset(source.dx, target.dy + 4));
      await tester.pump(const Duration(milliseconds: 500));
      await gesture.up();
      await tester.pumpAndSettle();
      expect(preferences.appOrder.first, ManagedApp.minimax);
      expect(find.text('persist through drag'), findsOneWidget);
      await preferences.saved;
      final restored = UiPreferences(read: () async => stored);
      addTearDown(restored.dispose);
      await restored.load();
      expect(restored.appOrder.first, ManagedApp.minimax);
      expect(restored.isAppVisible(ManagedApp.minimaxCn), isFalse);
    },
    variant: TargetPlatformVariant({TargetPlatform.macOS}),
  );
}
