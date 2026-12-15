import 'desktop_test_app.dart';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/main.dart';
import '../lib/app_sidebar.dart';

Future<void> desktop(WidgetTester tester, {double width = 1280}) async {
  tester.view.physicalSize = Size(width, 900);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(const AccountToolApp());
  await tester.pumpAndSettle();
}

Future<void> openInvitation(WidgetTester tester, String platform) async {
  await tester.tap(find.byKey(const Key('nav-accounts')));
  await tester.pumpAndSettle();
  final settings = find.byKey(ValueKey('application-settings-$platform'));
  await tester.ensureVisible(settings);
  await tester.pumpAndSettle();
  await tester.tap(settings);
  await tester.pumpAndSettle();
  await tester.ensureVisible(find.byKey(Key('$platform-invitation-code')));
  await tester.pumpAndSettle();
}

void main() {
  testDesktopWidgets(
    'WorkBuddy invitation settings save and survive navigation',
    (tester) async {
      await desktop(tester);
      await openInvitation(tester, 'workbuddy');
      expect(find.text('3wu5mr8ye2b0'), findsOneWidget);
      await tester.enterText(
        find.byKey(const Key('workbuddy-invitation-code')),
        'unsaved-workbuddy',
      );
      await tester.tap(find.byKey(const Key('nav-overview')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('workbuddy-invitation-code')), findsNothing);
      await openInvitation(tester, 'workbuddy');
      expect(find.text('unsaved-workbuddy'), findsOneWidget);
      await tester.tap(find.byKey(const Key('workbuddy-invitation-save')));
      await tester.pumpAndSettle();
      expect(find.text('邀请码已保存'), findsOneWidget);
    },
  );

  testDesktopWidgets(
    'secondary workspaces are reachable without example model credentials',
    (tester) async {
      await desktop(tester);
      for (final section in [
        'overview',
        'accounts',
        'models',
        'activity',
        'settings',
      ]) {
        await tester.tap(find.byKey(ValueKey('nav-$section')));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(find.textContaining('lp_demo'), findsNothing);
        expect(find.textContaining('127.0.0.1:5240'), findsNothing);
      }
    },
  );
  for (final width in [480.0, 760.0, 1280.0]) {
    testDesktopWidgets(
      'all regional workspaces remain available at width $width',
      (tester) async {
        await desktop(tester, width: width);
        final workspace = tester.state<AppWorkspaceState>(
          find.byType(AppWorkspace),
        );
        for (final app in ManagedApp.values) {
          workspace.selectApp(app);
          await tester.pumpAndSettle();
          expect(find.byKey(ValueKey('page-${app.name}')), findsOneWidget);
          expect(
            find.byKey(
              ValueKey(width <= 655 ? 'compact-app-menu' : 'account-apps'),
            ),
            findsOneWidget,
          );
          expect(find.byKey(const Key('platform-filter')), findsNothing);
          expect(
            tester.takeException(),
            isNull,
            reason: '${app.name} at $width',
          );
          expect(find.text('导入样例'), findsNothing);
        }
      },
    );
  }
}
