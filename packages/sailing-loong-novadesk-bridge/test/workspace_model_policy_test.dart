import 'package:flutter_test/flutter_test.dart';

import '../lib/personal_plan_schedule.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import '../lib/novadesk_model_routing.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';

PluginAccount identity(
  String provider,
  String key,
  List<String> ids, {
  bool giftOnly = false,
}) => PluginAccount(
  key: key,
  active: true,
  facts: {
    'provider': provider,
    'realm': 'cn',
    'uid': key,
    'label': key,
    'registrationId': key,
    'zcodeGiftOnly': giftOnly,
  },
  models: [
    for (final id in ids) {'id': id, 'apiId': id},
  ],
  usage: {'plan': '已核实套餐', 'windows': []},
);

void main() {
  test('personal hours survive restart without widening existing ZCode grants', () async {
    final accounts = WorkspaceFixtureAccounts();
    final restricted = identity('zcode', 'gift-account', ['GLM-5.3'], giftOnly: true);
    accounts.accounts..clear()..add(restricted);
    final store = MemoryAccountStore('zcode-hours')
      ..data = {
        'version': 5,
        'routing': {
          'version': 5,
          'applications': {'zcode': {'giftOnly': true}},
        },
      };
    final first = PluginModelService(accounts: accounts, store: store, port: 0);
    await first.start();
    expect(first.personalPlanSchedule, const PersonalPlanSchedule.closed());
    final hours = PersonalPlanSchedule.daily(startMinute: 1260, endMinute: 360);
    await first.setPersonalPlanSchedule(hours);
    await first.close();
    final second = PluginModelService(accounts: accounts, store: store, port: 0);
    await second.start();
    addTearDown(second.close);
    expect(second.personalPlanSchedule, hours);
    expect(second.giftOnlyForApp('zcode'), isFalse);
    expect(second.grants.single.enabled, isFalse);
    expect(second.grants.single.account.zcodeGiftOnly, isTrue);
  });

  test(
    'old and new accounts use their regional app model list after restart',
    () async {
      const ids = ['deepseek-flash', 'MiniMax-M3'];
      final accounts = WorkspaceFixtureAccounts();
      final first = identity('trae-cn', 'first', ids);
      final second = identity('trae-cn', 'second', ids);
      final off = identity('trae-cn', 'off', ids);
      final other = identity('workbuddy', 'other', ids);
      accounts.accounts
        ..clear()
        ..addAll([first, second, off, other]);
      final store = MemoryAccountStore('app-scope')
        ..data = {
          'version': 4,
          'grants': {
            for (final a in accounts.accounts)
              a.key: {
                'registrationId': a.registrationId,
                'enabled': a != off,
                'token': 'fixture-${a.key}',
                if (a == first || a == off) 'selectedModels': ['MiniMax-M3'],
              },
            'absent': {
              'selectedModels': ['MiniMax-M3'],
              'enabled': false,
            },
          },
          'routing': {
            'version': 4,
            'published': {for (final id in ids) id: true},
            'applications': {
              'trae-cn': {
                'models': {'MiniMax-M3': false},
              },
            },
            'accounts': {
              'deepseek-flash': {'second': false},
            },
            'previous': {
              'accounts': {
                'deepseek-flash': {'other': false},
              },
            },
            'legacy': {
              'models': {'deepseek-flash': false},
            },
          },
        };
      var service = PluginModelService(
        accounts: accounts,
        store: store,
        port: 0,
      );
      await service.start();
      addTearDown(() => service.close());
      Set<String> sources(String model) => {
        for (final b
            in service.catalog.singleWhere((m) => m.id == model).bindings)
          if (b.available) b.account.key,
      };
      expect(sources('deepseek-flash'), {'first', 'second', 'other'});
      expect(sources('MiniMax-M3'), {'other'});
      expect(NovaDeskModelRouting(service.catalog).accountModels.keys.toSet(), {
        'first',
        'second',
        'other',
      });
      expect(
        store.data['grants']['absent'].containsKey('selectedModels'),
        isFalse,
      );
      expect(store.data['grants']['first']['token'], 'fixture-first');
      expect(store.data['routing'].containsKey('accounts'), isFalse);
      expect(store.data['routing']['previous']?['accounts'], isNull);
      expect(store.data['routing']['legacy']?['models'], isNull);
      await service.close();
      final revision = store.revision;
      final added = identity('trae-cn', 'added', ids);
      accounts.accounts.add(added);
      service = PluginModelService(accounts: accounts, store: store, port: 0);
      await service.start();
      expect(store.revision, revision);
      expect(sources('deepseek-flash'), {'first', 'second', 'other'});
      await service.enable(added.key, true);
      expect(sources('deepseek-flash'), {'first', 'second', 'other', 'added'});
      expect(sources('MiniMax-M3'), {'other'});
      await service.setAppModel('trae-cn', 'deepseek-flash', false);
      expect(sources('deepseek-flash'), {'other'});
      expect(service.grants.where((g) => g.enabled).length, 4);
      await service.setAppModel('trae-cn', 'MiniMax-M3', true);
      expect(sources('MiniMax-M3'), {'first', 'second', 'other', 'added'});
    },
  );

  test('regional model policy respects personal ZCode funding limits and publication', () async {
    final accounts = WorkspaceFixtureAccounts();
    const trial = 'GLM-5.3-Flash-Trial', ordinary = 'GLM-5.3-Flash';
    final main = identity('zcode', 'main', [trial, ordinary, 'GLM-5.3']);
    final backup = identity('zcode', 'backup', [
      trial,
      ordinary,
      'GLM-5.3',
    ], giftOnly: true);
    final other = identity('qoder-cn', 'other', ['glm-5.3']);
    accounts.accounts
      ..clear()
      ..addAll([main, backup, other]);
    final store = MemoryAccountStore('legacy')
      ..data = {
        'version': 4,
        'enabled': false,
        'grants': {
          for (final a in accounts.accounts)
            a.key: {
              'enabled': true,
              'registrationId': a.registrationId,
              'token': 'fixture-${a.key}',
            },
        },
        'routing': {
          'version': 4,
          'accounts': {
            'glm-5.3-flash': {backup.key: false},
          },
          'published': {'glm-5.3': true, 'glm-5.3-flash': true},
        },
      };
    final service = PluginModelService(
      accounts: accounts,
      store: store,
      port: 0,
    );
    await service.start();
    addTearDown(service.close);
    Set<String> available(String id) => service.catalog
        .singleWhere((m) => m.id == id)
        .bindings
        .where((b) => b.available)
        .map((b) => b.account.key)
        .toSet();
    expect(available('glm-5.3'), {'main', 'other'});
    expect(available('glm-5.3-flash'), {'main', 'backup'});
    await service.setAppGiftOnly(true);
    expect(available('glm-5.3'), {'other'});
    expect(available('glm-5.3-flash'), {'main', 'backup'});
    await service.setAppModel('qoder-cn', 'glm-5.3', false);
    expect(available('glm-5.3'), isEmpty);
    expect(
      service.catalog.singleWhere((m) => m.id == 'glm-5.3').published,
      isTrue,
    );
    await service.setAppGiftOnly(false);
    expect(available('glm-5.3'), {'main'});
    await service.setAppModel('qoder-cn', 'glm-5.3', true);
    expect(available('glm-5.3'), {'main', 'other'});
  });
}
