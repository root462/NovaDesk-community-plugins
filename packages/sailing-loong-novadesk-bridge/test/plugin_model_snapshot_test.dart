import 'package:flutter_test/flutter_test.dart';

import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';

void main() {
  test(
    'catalog readers share the published observation until a policy change',
    () async {
      final accounts = WorkspaceFixtureAccounts();
      final service = PluginModelService(
        accounts: accounts,
        store: MemoryAccountStore('catalog'),
      );
      addTearDown(accounts.dispose);
      addTearDown(service.close);
      await service.start();
      final initial = service.catalog;
      expect(
        initial.singleWhere((m) => m.id == 'deepseek-flash').published,
        isFalse,
      );
      expect(service.catalog, same(initial));
      await service.setModelPublished('deepseek-flash', true);
      final updated = service.catalog;
      expect(
        updated.singleWhere((m) => m.id == 'deepseek-flash').published,
        isTrue,
      );
      expect(
        initial.singleWhere((m) => m.id == 'deepseek-flash').published,
        isFalse,
      );
      expect(service.catalog, same(updated));
      expect(accounts.refreshes, 0);
    },
  );

  testWidgets(
    'quota expiry publishes a new catalog with no gateway or view open',
    (tester) async {
      final accounts = WorkspaceFixtureAccounts();
      final now = tester.binding.clock.now;
      final service = PluginModelService(
        accounts: accounts,
        store: MemoryAccountStore('quota'),
        now: now,
      );
      try {
        final source = accounts.accounts.last;
        accounts.accounts
          ..clear()
          ..add(
            PluginAccount(
              key: source.key,
              facts: source.facts,
              active: true,
              models: source.models,
              usage: {
                'windows': [
                  {
                    'balance': 7,
                    'runsOut': 7,
                    'unit': 'credits',
                    'runsOutAt': now()
                        .add(const Duration(minutes: 1))
                        .toIso8601String(),
                  },
                ],
              },
            ),
          );
        await service.start();
        await service.enable(source.key, true);
        final model = service.catalog.single;
        expect(model.availableAccounts, 1);
        var updates = 0;
        service.addListener(() => updates++);
        await tester.pump(const Duration(minutes: 1));
        expect(updates, 1);
        expect(service.catalog.single.availableAccounts, 0);
        expect(
          service.catalog.single.bindings.single.quota.status.name,
          'expired',
        );
        expect(accounts.refreshes, 0);
      } finally {
        await service.close();
        accounts.dispose();
      }
    },
  );
}
