import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart' show FDialog;
import 'package:material_ui/material_ui.dart' show Scaffold;

import 'desktop_test_app.dart';
import '../lib/compact_accounts_table.dart';

import '../lib/account_contacts.dart';

void main() {
  test(
    'formats official contacts without revealing hidden digits or relay email',
    () {
      expect(
        AccountContacts.read({'phone': '+86 138-0000-1234'}).phone,
        '138****1234',
      );
      expect(AccountContacts.read({'phone': '138******34'}).phone, '138****34');
      expect(
        AccountContacts.read({'email': '13800001234@phone.local'}).phone,
        '138****1234',
      );
      expect(
        AccountContacts.read({'email': '13800001234@phone.local'}).email,
        isNull,
      );
      expect(
        AccountContacts.read({'email': 'm***@example.invalid'}).email,
        'm***@example.invalid',
      );
      expect(AccountContacts.read({'phone': 'opaque1a222222'}).phone, isNull);
      expect(AccountContacts.read({'phone': '123456'}).phone, isNull);
      expect(
        AccountContacts.fromGrant({
          'uid': '13800001234',
          'accountId': '13800001234',
        }).phone,
        isNull,
      );
      expect(AccountContacts.manual('34', '').phone, '****34');
      expect(
        AccountContacts.manual('', 'myname@example.invalid').email,
        'my***me@example.invalid',
      );
      expect(
        () => AccountContacts.manual('', 'not a contact'),
        throwsFormatException,
      );
    },
  );
  testDesktopWidgets(
    'search either contact and edit independent masked notes in account details',
    (tester) async {
      final facts = {
        'label': 'Nickname',
        'uid': 'verified',
        'contacts': {
          'phone': '138****1234',
          'email': 'al***en@example.invalid',
        },
      };
      var manual = const AccountContacts();
      Future<void> openAccount({required bool known}) async {
        final row = AccountTableEntry(
          id: 'uid',
          label: AccountContacts.displayLabel(facts),
          identity: 'verified',
          balance: '—',
          status: '已保存',
          details: const Text('额度'),
          contactDetails: (
            name: 'Nickname',
            official: known
                ? AccountContacts.read(facts['contacts'] as Map)
                : const AccountContacts(),
            manual: manual,
            status: 'verified',
            saveNote: (phone, email) async {
              manual = AccountContacts.manual(phone, email);
            },
          ),
        ).inApp('minimaxCn', 'MiniMax CN');
        await tester.pumpWidget(
          DesktopTestApp(
            home: Scaffold(
              body: SingleChildScrollView(
                child: CompactAccountsTable(entries: [row]),
              ),
            ),
          ),
        );
        if (known)
          for (final query in ['1234', 'en@example.invalid']) {
            await tester.enterText(
              find.byKey(const Key('account-search')),
              query,
            );
            await tester.pumpAndSettle();
            expect(
              find.text('Nickname · 138****1234 · al***en@example.invalid'),
              findsOneWidget,
            );
          }
        await tester.tap(find.byKey(const Key('account-minimaxCn/uid')));
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('账号资料'));
        await tester.tap(find.text('账号资料'));
        await tester.pumpAndSettle();
      }

      await openAccount(known: true);
      expect(find.text('138****1234'), findsOneWidget);
      expect(find.text('al***en@example.invalid'), findsOneWidget);
      expect(find.text('添加登录备注'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      await openAccount(known: false);
      await tester.ensureVisible(find.text('添加登录备注'));
      await tester.tap(find.text('添加登录备注'));
      await tester.pumpAndSettle();
      final fields = find.descendant(
        of: find.byType(FDialog),
        matching: find.byType(EditableText),
      );
      expect(fields, findsNWidgets(2));
      await tester.enterText(fields.at(0), '5678');
      await tester.enterText(fields.at(1), 'second@example.invalid');
      await tester.tap(find.text('保存').last);
      await tester.pumpAndSettle();
      expect(manual.fields, {
        'phone': '****5678',
        'email': 'se***nd@example.invalid',
      });
    },
  );
}
