import 'desktop_test_app.dart';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show ThemeMode;

import '../lib/main.dart';
import '../lib/ui_preferences.dart';

void main() {
  testDesktopWidgets(
    'settings use Forui controls and retain the selected preferences',
    (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final preferences = UiPreferences();
      addTearDown(preferences.dispose);
      await tester.pumpWidget(AccountToolApp(preferences: preferences));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('nav-settings')));
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byKey(const Key('appearance-theme')),
          matching: find.byType(FButton),
        ),
        findsNWidgets(3),
      );
      expect(find.text('精简导航'), findsNothing);
      expect(find.byType(FButton), findsWidgets);
      await tester.tap(find.text('深色'));
      await tester.pumpAndSettle();
      expect(preferences.themeMode, ThemeMode.dark);
      await tester.tap(find.text('舒适'));
      await tester.pumpAndSettle();
      expect(preferences.comfortable, isTrue);
      expect(tester.takeException(), isNull);
    },
  );

  testDesktopWidgets(
    'application uses the official Forui desktop theme and locale',
    (tester) async {
      tester.view.physicalSize = const Size(1280, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final preferences = UiPreferences();
      addTearDown(preferences.dispose);
      await tester.pumpWidget(AccountToolApp(preferences: preferences));
      await tester.pumpAndSettle();

      expect(find.byType(FTheme), findsOneWidget);
      final context = tester.element(find.byKey(const Key('app-sidebar')));
      expect(
        context.theme.colors,
        loongPassDesignTheme(Brightness.light).colors,
      );
      expect(
        context.theme.typography.body.fontFamily,
        FTypeface.defaultFontFamily,
      );
      expect(context.theme.typography.body.fontFamilyFallback, [
        'SourceHanSansSC',
      ]);
      expect(
        context.theme.typography.body.sm.fontSize,
        FTheme.neutral.light.desktop.typography.body.sm.fontSize,
      );
      expect(Localizations.localeOf(context).languageCode, 'zh');

      preferences.setTheme(ThemeMode.dark);
      await tester.pumpAndSettle();
      expect(
        context.theme.colors,
        loongPassDesignTheme(Brightness.dark).colors,
      );
      await tester.tap(find.byKey(const Key('nav-accounts')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('visible-workbuddy')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('app-settings-workbuddy')));
      await tester.pumpAndSettle();
      final invitation = tester.element(
        find.byKey(const Key('workbuddy-invitation-code')),
      );
      expect(
        invitation.theme.colors,
        loongPassDesignTheme(Brightness.dark).colors,
      );
      preferences.setTheme(ThemeMode.light);
      await tester.pumpAndSettle();
      expect(
        context.theme.colors,
        loongPassDesignTheme(Brightness.light).colors,
      );
      expect(tester.takeException(), isNull);
    },
  );
}
