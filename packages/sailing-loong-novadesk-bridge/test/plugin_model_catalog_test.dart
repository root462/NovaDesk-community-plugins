import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';

import '../lib/plugin_accounts.dart';
import '../lib/plugin_credit_balance.dart';
import '../lib/plugin_model_catalog.dart';
import '../lib/model_names.dart';
import '../lib/novadesk_model_routing.dart';
import '../lib/model_directory_seed.g.dart';
import '../lib/official_model_directory.dart';
import '../lib/plugin_model_quota.dart';

final now = DateTime.utc(2026, 11, 15, 2);

PluginModelGrant grant(
  String key,
  String provider,
  List<Map<String, dynamic>> models, {
  List<Map<String, dynamic>> windows = const [],
  List<Map<String, dynamic>> restricted = const [],
  bool enabled = true,
  String? error,
}) => PluginModelGrant(
  PluginAccount(
    key: key,
    facts: {'provider': provider, 'label': key, 'registrationId': key},
    active: true,
    models: models,
    planRestrictedModels: restricted,
    usage: {'windows': windows},
    error: error,
  ),
  'synthetic',
  enabled,
);

void main() {
  test('InkStone verification checks exact wire IDs and changes without a plugin update', () {
    const provider = 'intern-inkstone';
    final account = grant('ink', provider, [
      for (final id in [
        'glm-5.3',
        'deepseek-v4.1-flash-1017',
        'glm-5.4',
        'Sage-A1.5-Taiyi',
        'GLM-5.3',
        'intern-decision-4b',
      ])
        {
          'id': id,
          'apiId': id,
          'name': 'glm-5.3',
          'decides': id == 'intern-decision-4b',
        },
      {'id': 'intern-s2', 'apiId': 'unapproved'},
    ]);
    final settings = {
      'version': modelRoutingVersion,
      'published': {
        'glm-5.3': true,
        'glm-5.4': true,
        'intern-decision-4b': true,
      },
      'applications': {
        provider: {
          'models': {'glm-5.3': false},
        },
      },
    };
    final initial = pluginModelCatalog([account], settings, now);
    expect(initial.map((m) => m.id), [
      'glm-5.3',
      'deepseek-flash',
      'intern-decision-4b',
    ]);
    expect(initial.first.bindings.length, 1);
    expect(initial.first.availableAccounts, 0);
    expect(initial[1].published, isFalse);
    expect(initial[1].bindings.single.nativeId, 'deepseek-v4.1-flash-1017');
    final decision = initial.last;
    expect(decision.bindings.single.supportsChat, isFalse);
    expect(decision.clientModelId, decision.publicId);
    for (final priority in AutoRoutingPriority.values) {
      final routing = NovaDeskModelRouting(initial, priority: priority);
      expect(routing.availableAccounts, {'ink'});
      expect(routing.groups.keys, [decision.groupId]);
      expect(routing.aliases, isEmpty);
      expect(routing.candidates, isEmpty);
      expect(routing.preferred, isNull);
    }

    final data = jsonDecode(bundledModelDirectoryJson);
    final models = data['verifiedModels'][provider] as List;
    models.add('glm-5.4');
    final updated = pluginModelCatalog(
      [account],
      settings,
      now,
      directory: OfficialModelDirectory.parse(jsonEncode(data)),
    );
    expect(updated.first.availableAccounts, 0);
    final routes = NovaDeskModelRouting(updated);
    expect(routes.candidates.single.id, 'glm-5.4');
    expect(routes.groups[NovaDeskModelRouting.autoGroupId]!.members, [
      routes.candidates.single.publicId,
    ]);
    models.clear();
    final closed = OfficialModelDirectory.parse(jsonEncode(data));
    expect(
      pluginModelCatalog([account], settings, now, directory: closed),
      isEmpty,
    );
    expect(
      closed.preservesRestrictionsOf(OfficialModelDirectory.bundled),
      isTrue,
    );
    data['verifiedModels'].remove(provider);
    expect(
      OfficialModelDirectory.parse(jsonEncode(data))
          .preservesRestrictionsOf(OfficialModelDirectory.bundled),
      isFalse,
    );
  });

  test(
    'verification data rejects unknown, malformed and duplicate native IDs',
    () {
      final data = jsonDecode(bundledModelDirectoryJson);
      for (final invalid in [
        null,
        '*',
        ['absent'],
        ['GLM_53'],
        [42],
        ['glm-5.3', 'glm-5.3'],
      ]) {
        data['verifiedModels']['intern-inkstone'] = invalid;
        expect(
          () => OfficialModelDirectory.parse(jsonEncode(data)),
          throwsFormatException,
        );
      }
    },
  );

  test(
    'reported plan restrictions add app sources without granting a route',
    () {
      final restricted = [
        {'id': 'glm-5.4', 'name': 'GLM-5.4'},
        {'id': 'kimi-k3.1-pro', 'name': 'Kimi-K3.1-Pro'},
      ];
      final trae = grant('trae', 'trae-cn', [
        {'id': 'deepseek-flash'},
      ], restricted: restricted);
      final work = grant('work', 'workbuddy', [
        {'id': 'glm-5.4'},
        {'id': 'deepseek-flash'},
      ]);
      final catalog = pluginModelCatalog(
        [trae, work],
        {
          'version': modelRoutingVersion,
          'published': {'glm-5.4': true, 'kimi-k3.1-pro': true},
        },
        now,
      );
      final glm = catalog.singleWhere((m) => m.id == 'glm-5.4');
      expect(glm.sourceProviders, {'trae-cn', 'workbuddy'});
      expect(glm.restrictedFor(trae.account), isTrue);
      expect(glm.availableAccounts, 1);
      final kimi = catalog.singleWhere((m) => m.id == 'kimi-k3.1-pro');
      expect(kimi.sourceProviders, {'trae-cn'});
      expect(kimi.bindings, isEmpty);
      final routing = NovaDeskModelRouting(catalog);
      expect(routing.accountModels.keys, ['work']);
      expect(routing.groups.containsKey(kimi.groupId), isFalse);
      trae.account.models.add({'id': 'glm-5.4'});
      final upgraded = pluginModelCatalog(
        [trae, work],
        {},
        now,
      ).singleWhere((m) => m.id == 'glm-5.4');
      expect(upgraded.availableAccounts, 2);
      expect(upgraded.planRestrictedAccounts, isEmpty);
    },
  );

  test('withdrawing a preview ID cannot make its relabelled slot serve the stable release', () {
    final data = jsonDecode(bundledModelDirectoryJson);
    data['publishers']['stepfun']['models'].remove('step-5-preview');
    final directory = OfficialModelDirectory.parse(jsonEncode(data));
    final models = pluginModelCatalog(
      [
        grant('stable', 'workbuddy', [
          {'id': 'step-5', 'name': 'Step-5'},
        ]),
        grant('preview', 'trae-cn', [
          {'id': 'step-5-preview', 'name': 'Step-5'},
        ]),
      ],
      {
        'version': 4,
        'published': {'step-5': true},
      },
      now,
      directory: directory,
    );
    expect(
      models.singleWhere((m) => m.published).bindings.map((b) => b.account.key),
      ['stable'],
    );
    expect(
      models.singleWhere((m) => !m.official).bindings.single.nativeId,
      'step-5-preview',
    );
  });

  test('TRAE CN and WorkBuddy serve the documented Step 5 release with their native request IDs', () {
    final catalog = pluginModelCatalog(
      [
        grant('buddy', 'workbuddy', [
          {'id': 'glm-5.4', 'name': 'GLM-5.4', 'apiId': 'glm-5.4'},
          {'id': 'step-5', 'name': 'Step-5', 'apiId': 'step-5'},
        ]),
        grant('trae', 'trae-cn', [
          {'id': 'step-5-preview', 'name': 'Step-5', 'apiId': 'step-5-preview'},
          {
            'id': 'step-5-preview-max',
            'name': 'Step-5 (Max)',
            'apiId': 'step-5-preview-max',
          },
        ]),
      ],
      {
        'version': 4,
        'published': {'step-5': true},
      },
      now,
    );
    expect(
      {
        for (final m in catalog.where((m) => m.official))
          m.id: m.bindings.map((b) => b.native['apiId']).toSet(),
      },
      {
        'glm-5.4': {'glm-5.4'},
        'step-5': {'step-5', 'step-5-preview', 'step-5-preview-max'},
      },
    );
    expect(catalog.where((m) => m.published).map((m) => m.id), ['step-5']);
    for (final (provider, label) in [
      ('trae-cn', 'Step-5-Preview'),
      ('trae-global', 'Step-5'),
      ('workbuddy', 'Step-5'),
    ]) {
      expect(
        officialModelId(provider, {
          'id': 'step-5-preview',
          'name': label,
          'apiId': 'step-5-preview',
        }),
        'step-5-preview',
      );
    }
  });

  test('expiring batch shows only matching published, available, paid models of its account', () {
    final later = now.add(const Duration(days: 2)),
        earlier = now.add(const Duration(days: 1));
    Map<String, dynamic> window(DateTime time, List<String> models) => {
      'models': models,
      'balance': 50,
      'runsOut': 12.5,
      'unit': 'credits',
      'runsOutAt': time.toIso8601String(),
    };
    final account = grant(
      'one',
      'workbuddy',
      [
        {'id': 'glm-5.3'},
        {'id': 'MiniMax-M3'},
        {'id': 'deepseek-flash', 'free': true},
      ],
      windows: [
        window(earlier, ['MiniMax-M3']),
        window(later, ['glm-5.3', 'deepseek-flash']),
      ],
    );
    final other = grant(
      'two',
      'workbuddy',
      [
        {'id': 'MiniMax-M3'},
      ],
      windows: [
        window(later, ['MiniMax-M3']),
      ],
    );
    final settings = {
      'version': 4,
      'published': {
        'glm-5.3': true,
        'MiniMax-M3': true,
        'deepseek-flash': true,
      },
    };
    final catalog = pluginModelCatalog([account, other], settings, now);
    final batches = pluginCreditExpiryBatches(account.account.usage, {}, now);
    expect(
      spendableModels(catalog, account.account, batches.last, batches, now),
      ['glm-5.3'],
    );
    expect(
      spendableModels(catalog, account.account, batches.first, batches, now),
      ['MiniMax-M3'],
    );
    expect(
      spendableModels(catalog, account.account, batches.first, [
        ...batches,
        batches.first,
      ], now),
      isEmpty,
    );
    expect(
      spendableModels(
        pluginModelCatalog([account], {}, now),
        account.account,
        batches.last,
        batches,
        now,
      ),
      isEmpty,
    );
  });

  test('retired account and alias choices leave historical order and publication intact', () {
    final saved = upgradeModelRouting({
      'accounts': {
        'glm-5.3': {'cn': false},
      },
      'models': {'trae-cn/glm-5.3-max': false},
      'order': ['trae-cn/glm-5.3-max', 'glm-5.3'],
    });
    expect(pluginModelCatalog([], saved, now), isEmpty);
    final grants = [
      grant('cn', 'trae-cn', [
        {'id': 'glm-5.3'},
        {'id': 'glm-5.3-max'},
      ]),
    ];
    final model = pluginModelCatalog(grants, saved, now).single;
    expect(model.published, isFalse);
    expect(model.bindings.where((b) => b.available).map((b) => b.nativeId), [
      'glm-5.3',
      'glm-5.3-max',
    ]);
    expect(saved['legacy']['order'], ['trae-cn/glm-5.3-max', 'glm-5.3']);
  });

  test('published TRAE aliases merge without changing account request IDs', () {
    final grants = [
      grant('qoder', 'qoder-cn', [
        {'id': 'glm-5.3'},
        {'id': 'dfmodel'},
      ]),
      grant(
        'trae',
        'trae-cn',
        [
          {'id': 'DeepSeek-V4-Flash-Official', 'name': 'DeepSeek-V4-Flash'},
          {
            'id': 'DeepSeek-V4-Flash-Official-max',
            'name': 'DeepSeek-V4-Flash (Max)',
            'apiId': 'trae-max-wire',
          },
        ],
        windows: [
          {
            'models': ['DeepSeek-V4-Flash-Official-max'],
            'balance': 37.25,
            'unit': 'credits',
            'runsOut': 12.5,
            'runsOutAt': '2026-11-16T03:00:00Z',
          },
        ],
      ),
    ];
    final settings = {
      'version': 2,
      'defaultModelEnabled': false,
      'order': ['deepseek-v4-flash-(max)', 'glm-5.3'],
      'models': {'deepseek-v4-flash-(max)': true},
      'published': {'deepseek-v4-flash-(max)': true},
      'accounts': {
        'deepseek-v4-flash': {'trae': false},
      },
    };

    final catalog = pluginModelCatalog(grants, settings, now);
    expect(catalog.map((model) => model.id), ['deepseek-flash', 'glm-5.3']);
    final flash = catalog.first;
    expect(flash.name, 'deepseek-flash');
    expect(flash.published, isTrue);
    expect(flash.bindings.map((b) => b.nativeId), [
      'DeepSeek-V4-Flash-Official-max',
      'dfmodel',
      'DeepSeek-V4-Flash-Official',
    ]);
    expect(flash.bindings.first.native['apiId'], 'trae-max-wire');
    expect(flash.bindings.first.expiry!.amount!.amount, 12.5);
    expect(flash.bindings.first.expiry!.amount!.unit, 'credits');
    expect(flash.bindings.last.enabled, isTrue);

    final edited = upgradeModelRouting(settings)
      ..['published'] = {'deepseek-flash': false};
    expect(pluginModelCatalog(grants, edited, now).first.published, isFalse);
    grants.last.account.models.clear();
    expect(pluginModelCatalog(grants, settings, now).first.published, isTrue);
  });

  test('Qoder resolves a reused slot using each account model label', () {
    for (final (name, expected) in [
      ('Qwen3.7-Max', 'qwen3.7-max'),
      ('Qwen4-Max', 'qwen4-max'),
      ('Qwen4-Max-Preview', 'qwen4-max-preview'),
      ('unknown', null),
    ]) {
      expect(
        officialModelId('qoder-cn', {'id': 'qmodel_latest', 'name': name}),
        expected,
      );
    }
    expect(
      officialModelId('qoder-cn', {
        'id': 'qmodel_latest_preview',
        'name': 'Qwen4-Max-Preview',
      }),
      'qwen4-max-preview',
    );
  });

  test('regional channel IDs resolve official model aliases', () {
    for (final (provider, native, expected) in [
      ('trae-cn', 'glm-5.3-max', 'glm-5.3'),
      ('trae-global', 'gemini-3.1-pro-max', 'gemini-3.1-pro-preview'),
      ('trae-cn', 'glm-5.1', 'glm-5.1'),
      ('trae-cn', 'glm-5', 'glm-5'),
      ('trae-cn', 'glm-4.7', 'glm-4.7'),
      ('trae-cn', 'glm-4.6', 'glm-4.6'),
      ('qoder-cn', 'dfmodel', 'deepseek-flash'),
      ('trae-cn', 'DeepSeek-V4-Flash-Official-max', 'deepseek-flash'),
      ('trae-cn', 'DeepSeek-V4-Pro-Official-max', 'deepseek-v4-pro'),
      ('trae-cn', 'qwen4-max-max', 'qwen4-max'),
      ('trae-cn', 'qwen3.8-max', 'qwen3.8-max'),
      ('trae-cn', 'kimi-k2.8-preview-max', 'kimi-for-coding'),
      ('trae-cn', 'kimi-k3.1-pro-auto-max', 'kimi-k3.1-pro'),
      ('trae-cn', 'mimo-v2.6-flash-max', 'mimo-v2.6-flash'),
      ('trae-cn', 'step-5-preview-max', 'step-5-preview'),
      ('workbuddy', 'hy4std', 'hy4'),
      ('workbuddy', 'hy4flash-free', 'hy4-flash'),
      ('workbuddy', 'hy4flash', 'hy4-flash'),
      ('zcode', 'GLM-5.3-Flash-Trial', 'glm-5.3-flash'),
      ('qoder-cn', 'dfmodel@1m', 'deepseek-flash'),
    ]) {
      expect(officialModelId(provider, {'id': native}), expected);
    }
  });

  test(
    'channel labels identify Seed retargeting and the Loomy Spark alias',
    () {
      for (final (provider, id, name, expected) in [
        (
          'trae-cn',
          'Doubao-Seed-2.0-Code',
          'Doubao-Seed-2.1-Turbo',
          'doubao-seed-2.1-turbo',
        ),
        (
          'trae-cn',
          'Doubao-Seed-2.1-Pro-max',
          'Seed-2.1-Pro-0915 (Max)',
          'doubao-seed-2.1-pro',
        ),
        ('loomy', 'spark-x', 'Spark-X2.5 (限时免费) (x0.0)', 'spark-x2.5'),
      ]) {
        expect(officialModelId(provider, {'id': id, 'name': name}), expected);
      }
    },
  );

  test('an app rule covers all native aliases when a catalog disappears', () {
    final grants = [
      grant('base', 'trae-cn', [
        {'id': 'glm-5.3'},
      ]),
      grant('max', 'trae-cn', [
        {'id': 'glm-5.3-max'},
      ]),
    ];
    final settings = {
      'version': modelRoutingVersion,
      'applications': {
        'trae-cn': {
          'models': {'glm-5.3': false},
        },
      },
      'published': {'glm-5.3': true},
    };
    expect(
      pluginModelCatalog(grants, settings, now).single.availableAccounts,
      0,
    );
    grants.first.account.models.clear();
    final remaining = pluginModelCatalog(grants, settings, now).single;
    expect(remaining.published, isTrue);
    expect(remaining.availableAccounts, 0);
  });

  test('same named regional models share an expiry-ordered account pool', () {
    final grants = [
      grant(
        'global',
        'minimax-code-global',
        [
          {
            'id': 'MiniMax-Image',
            'name': 'MiniMax Image',
            'outputs': ['image'],
          },
        ],
        windows: [
          {
            'balance': 393.36,
            'runsOut': 393.36,
            'unit': 'credits',
            'runsOutAt': '2026-12-06T00:00:00Z',
          },
        ],
      ),
      grant(
        'cn',
        'minimax-code',
        [
          {
            'id': 'MiniMax-Image',
            'name': 'MiniMax Image',
            'outputs': ['image'],
          },
        ],
        windows: [
          {
            'balance': 278.68,
            'runsOut': 278.68,
            'unit': 'credits',
            'runsOutAt': '2026-11-17T00:00:00Z',
          },
        ],
      ),
    ];
    final model = pluginModelCatalog(grants, {}, now).single;
    expect(model.id, 'minimax-image');
    expect(model.name, 'MiniMax Image');
    expect(model.official, isFalse);
    expect(model.availableAccounts, 2);
    expect(model.bindings.map((b) => b.account.key), ['cn', 'global']);
    expect(model.bindings.first.expiry!.amount!.amount, 278.68);
    expect(model.bindings.first.expiry!.amount!.unit, 'credits');
    expect(model.bindings.last.expiry!.amount!.amount, 393.36);
    expect(model.bindings.map((b) => b.exportedId), [
      'accounts/cn/minimax-code/MiniMax-Image',
      'accounts/global/minimax-code-global/MiniMax-Image',
    ]);

    final migrated = pluginModelCatalog(grants, {
      'order': [
        'minimax-code-global/MiniMax-Image',
        'minimax-code/MiniMax-Image',
      ],
      'models': {'minimax-code/MiniMax-Image': false},
    }, now).single;
    expect(migrated.published, isFalse);
    expect(migrated.preferred, isNull);
    expect(migrated.bindings.first.account.key, 'cn');
    expect(migrated.availableAccounts, 2);
  });

  test('renewable refused windows recover at reset while expired credits stay unavailable', () {
    final reset = now.add(const Duration(minutes: 1));
    final window = {
      'name': 'WorkBuddy token window',
      'models': ['deepseek-flash'],
      'used': 100,
      'amount': 2000000,
      'limit': 2000000,
      'unit': 'tokens',
      'refused': true,
      'resetsAt': reset.toIso8601String(),
    };
    final usage = {
      'windows': [window],
    };
    expect(
      pluginModelQuota(usage, 'deepseek-flash', now).status,
      ModelQuotaStatus.exhausted,
    );
    expect(
      pluginModelQuota(usage, 'deepseek-flash', reset).status,
      ModelQuotaStatus.unknown,
    );
    expect(
      pluginModelQuota(
        usage,
        'deepseek-flash',
        reset.add(const Duration(seconds: 1)),
      ).status,
      ModelQuotaStatus.unknown,
    );
    expect(
      pluginModelQuota(
        {
          'windows': [
            {...window, 'balance': 0},
          ],
        },
        'deepseek-flash',
        reset,
      ).status,
      ModelQuotaStatus.unknown,
    );
    expect(
      pluginModelQuota(
        {
          'windows': [
            {
              ...window,
              'balance': 12.25,
              'used': 0,
              'runsOut': 12.25,
              'runsOutAt': reset.toIso8601String(),
            },
          ],
        },
        'deepseek-flash',
        reset,
      ).status,
      ModelQuotaStatus.expired,
    );
  });

  test('model windows match native sized IDs and allowlist precedence', () {
    const sized = {
      'models': ['model@256k'],
    };
    expect(modelWindowApplies(sized, 'MODEL@256K'), isTrue);
    expect(modelWindowApplies(sized, 'model'), isTrue);
    expect(modelWindowApplies(sized, 'model@500k'), isFalse);
    expect(
      modelWindowApplies({
        'models': ['model'],
      }, 'model@500k'),
      isTrue,
    );
    expect(
      modelWindowApplies({
        'models': ['model'],
        'notModels': ['model'],
      }, 'model'),
      isTrue,
    );
    expect(
      modelWindowApplies({
        'notModels': ['model@256k'],
      }, 'model@500k'),
      isTrue,
    );
    expect(
      modelWindowApplies({
        'notModels': ['model@256k'],
      }, 'model'),
      isFalse,
    );
    expect(
      modelWindowApplies({'model': 'other', ...sized}, 'model@256k'),
      isFalse,
    );
  });

  test(
    'freeFirst narrows explicit paid allowlists and drops empty windows',
    () {
      const model = 'GLM-5.3-Flash', trial = '$model-Trial';
      final usage = modelRoutingUsage(
        'zcode',
        [
          {'id': model},
          {'id': trial},
          {'id': 'GLM-5.2'},
        ],
        {
          'windows': [
            {
              'name': 'paid only',
              'models': [model],
              'used': 100,
            },
            {
              'name': 'shared paid',
              'models': [model, 'GLM-5.2'],
              'used': 100,
            },
            {
              'name': 'gift',
              'models': [trial],
              'balance': 12.25,
              'unit': 'credits',
            },
          ],
        },
        now,
      )!;
      final windows = (usage['windows'] as List).cast<Map>();
      expect(windows.map((w) => w['name']), ['shared paid', 'gift']);
      expect(windows.first['models'], ['GLM-5.2']);
      expect((windows.last['models'] as List).toSet(), {trial, model});
      expect(
        pluginModelQuota(usage, model, now).status,
        ModelQuotaStatus.available,
      );
      expect(
        pluginModelQuota(usage, 'GLM-5.2', now).status,
        ModelQuotaStatus.exhausted,
      );
    },
  );

  test('confirmed expired authorization excludes a positive cached balance while a failed usage query retains it', () {
    final catalog = pluginModelCatalog(
      [
        grant(
          'expired',
          'qoder',
          [
            {'id': 'dfmodel'},
          ],
          error: 'authorization_required',
          windows: [
            {
              'balance': 12.25,
              'unit': 'credits',
              'runsOutAt': '2026-11-15T03:00:00Z',
              'runsOut': 12.25,
            },
          ],
        ),
        grant(
          'cached',
          'qoder',
          [
            {'id': 'dfmodel'},
          ],
          error: 'usage_unavailable',
          windows: [
            {
              'balance': 10.0625,
              'unit': 'credits',
              'runsOutAt': '2026-11-16T03:00:00Z',
              'runsOut': 10.0625,
            },
          ],
        ),
      ],
      {
        'version': 4,
        'published': {'deepseek-flash': true},
      },
      now,
    );
    expect(catalog.single.preferred!.account.key, 'cached');
    expect(catalog.single.availableAccounts, 1);
    final expired = catalog.single.bindings.singleWhere(
      (b) => b.account.key == 'expired',
    );
    expect(expired.account.active, isTrue);
    expect(expired.grant.authorizationRequired, isTrue);
    expect(expired.available, isFalse);
    expect(expired.expiry!.amount!.amount, 12.25);
    expect(expired.expiry!.amount!.unit, 'credits');
  });
  test(
    'official API names group known channel context and snapshot aliases only',
    () {
      for (final entry in <(String, String, String)>[
        ('workbuddy', 'claude-opus-5.5', 'claude-opus-5-5'),
        ('workbuddy', 'claude-opus-4.8-1m', 'claude-opus-4-8'),
        ('trae', 'gemini-3.1-pro-max', 'gemini-3.1-pro-preview'),
        ('trae', 'gpt-5.4-max', 'gpt-5.4'),
        ('minimax-code', 'MiniMax-M3.1-Flash-Preview', 'MiniMax-M3.1-Flash'),
        ('loomy', 'Kimi-k2.6', 'kimi-k2.6'),
      ]) {
        expect(officialModelId(entry.$1, {'id': entry.$2}), entry.$3);
      }
      expect(
        officialModelId('qoder', {'id': 'ultimate', 'name': 'Ultimate'}),
        isNull,
      );
      expect(officialModelId('other', {'id': 'dfmodel'}), isNull);
      expect(officialModelId('trae', {'id': 'gpt-5.4-unverified'}), isNull);
    },
  );
  test(
    'a gift-only ZCode account publishes only its native trial bindings',
    () {
      const plain = 'GLM-5.3-Flash', trial = '$plain-Trial';
      final native = [
        {'id': plain, 'apiId': plain},
        {'id': trial, 'apiId': trial},
        {'id': 'GLM-5.3', 'apiId': 'GLM-5.3'},
      ];
      final limited = PluginModelGrant(
        PluginAccount(
          key: 'limited',
          facts: {
            'provider': 'zcode',
            'label': 'limited',
            'registrationId': 'one',
            'zcodeGiftOnly': true,
          },
          active: true,
          models: native,
        ),
        'synthetic',
        true,
      );
      final models = pluginModelCatalog(
        [limited, grant('other', 'zcode', native)],
        {},
        now,
      );
      final bindings = models.expand((model) => model.bindings);
      expect(
        bindings
            .where((b) => b.account.key == 'limited' && b.enabled)
            .map((b) => b.nativeId),
        [trial],
      );
      expect(
        bindings.where((b) => b.account.key == 'other').map((b) => b.nativeId),
        containsAll([trial, plain, 'GLM-5.3']),
      );
    },
  );

  test('ZCode ordinary freeFirst model uses a live gift expiry and keeps its paid fallback', () {
    final models = pluginModelCatalog(
      [
        grant(
          'z',
          'zcode',
          [
            {'id': 'GLM-5.3-Flash'},
            {'id': 'GLM-5.3-Flash-Trial'},
          ],
          windows: [
            {
              'name': 'Coding',
              'used': 100,
              'notModels': ['GLM-5.3-Flash-Trial'],
            },
            {
              'name': 'Gift',
              'models': ['GLM-5.3-Flash-Trial'],
              'used': 25,
              'amount': 250,
              'limit': 1000,
              'runsOut': 750,
              'runsOutAt': '2026-11-16T02:00:00Z',
            },
          ],
        ),
      ],
      const {},
      now,
    );
    final ordinary = models.single.bindings.singleWhere((b) => !b.giftOnly);
    expect(ordinary.available, isTrue);
    expect(ordinary.expiry!.at, DateTime.utc(2026, 11, 16, 2));
    expect(
      ordinary.expiry!.amount,
      isNull,
      reason: 'The supplier did not declare the gift unit.',
    );
  });
  test(
    'channel aliases share the official model while preserving native identity',
    () {
      final models = pluginModelCatalog(
        [
          grant('a', 'workbuddy', [
            {'id': 'deepseek-v4.1-flash', 'name': 'DeepSeek V4.1 Flash'},
          ]),
          grant('b', 'qoder', [
            {'id': 'dfmodel', 'name': 'DeepSeek-Flash'},
          ]),
          grant('c', 'zcode', [
            {'id': 'GLM-5.3-Flash-Trial', 'name': 'GLM 5.3 Flash Trial'},
          ]),
        ],
        const {},
        now,
      );
      final flash = models.singleWhere((m) => m.id == 'deepseek-flash');
      expect(flash.bindings.map((b) => b.nativeId), [
        'deepseek-v4.1-flash',
        'dfmodel',
      ]);
      expect(flash.bindings.map((b) => b.account.key), ['a', 'b']);
      expect(
        models
            .singleWhere((m) => m.id == 'glm-5.3-flash')
            .bindings
            .single
            .giftOnly,
        isTrue,
      );
    },
  );

  test('routing expires applicable remaining quota, excluding another model and renewal dates', () {
    final models = pluginModelCatalog(
      [
        grant(
          'later',
          'qoder',
          [
            {'id': 'dfmodel', 'name': 'DeepSeek-Flash'},
          ],
          windows: [
            {
              'models': ['dmodel'],
              'runsOutAt': '2026-11-15T03:00:00Z',
              'runsOut': 90,
              'unit': 'credits',
            },
            {
              'models': ['dfmodel'],
              'runsOutAt': '2026-11-17T02:00:00Z',
              'runsOut': 24.5,
              'unit': 'credits',
              'balance': 24.5,
            },
          ],
        ),
        grant(
          'first',
          'workbuddy',
          [
            {'id': 'deepseek-v4.1-flash'},
          ],
          windows: [
            {
              'models': ['deepseek-v4.1-flash'],
              'runsOutAt': '2026-11-16T02:00:00Z',
              'runsOut': 12.25,
              'unit': 'credits',
              'limit': 20,
              'amount': 7.75,
            },
          ],
        ),
        grant(
          'unknown',
          'loomy',
          [
            {'id': 'DeepSeek-V4.1-Flash'},
          ],
          windows: [
            {
              'balance': 200,
              'unit': 'credits',
              'resetsAt': '2026-11-15T02:30:00Z',
            },
          ],
        ),
      ],
      const {},
      now,
    );
    final rows = models.single.bindings;
    expect(rows.map((b) => b.account.key), ['first', 'later', 'unknown']);
    expect(rows.first.expiry!.at, DateTime.utc(2026, 11, 16, 2));
    expect(rows.first.expiry!.amount!.amount, 12.25);
    expect(rows.first.expiry!.amount!.unit, 'credits');
    expect(rows.last.expiry, isNull);
  });

  test('exhausted and expired entitlements cannot lead a new session', () {
    final models = pluginModelCatalog(
      [
        grant(
          'empty',
          'qoder',
          [
            {'id': 'dfmodel'},
          ],
          windows: [
            {
              'balance': 0,
              'unit': 'credits',
              'runsOutAt': '2026-11-15T03:00:00Z',
              'runsOut': 0,
            },
          ],
        ),
        grant(
          'expired',
          'qoder',
          [
            {'id': 'dfmodel'},
          ],
          windows: [
            {
              'balance': 9,
              'unit': 'credits',
              'runsOutAt': '2026-11-14T03:00:00Z',
              'runsOut': 9,
            },
          ],
        ),
        grant(
          'live',
          'qoder',
          [
            {'id': 'dfmodel'},
          ],
          windows: [
            {'balance': 5, 'unit': 'credits'},
          ],
        ),
      ],
      const {
        'version': 4,
        'published': {'deepseek-flash': true},
      },
      now,
    );
    expect(models.single.availableAccounts, 1);
    expect(models.single.preferred!.account.key, 'live');
    expect(
      models.single.bindings
          .singleWhere((b) => b.account.key == 'expired')
          .status,
      ModelQuotaStatus.expired,
    );
  });

  test('app model policy preserves order and the account for other supported models', () {
    final models = pluginModelCatalog(
      [
        grant('same', 'qoder', [
          {'id': 'dfmodel'},
          {'id': 'dmodel'},
        ]),
      ],
      {
        'version': 4,
        'published': {'deepseek-v4-pro': true},
        'order': ['deepseek-v4-pro', 'deepseek-flash'],
        'applications': {
          'qoder': {
            'models': {'deepseek-flash': false},
          },
        },
      },
      now,
    );
    expect(models.map((m) => m.id), ['deepseek-v4-pro', 'deepseek-flash']);
    expect(models.first.preferred!.account.key, 'same');
    expect(models.last.availableAccounts, 0);
    expect(
      models.last.bindings.single.account,
      same(models.first.bindings.single.account),
    );
  });

  test('models that give neither text nor an image stay out of discovery', () {
    final catalog = pluginModelCatalog(
      [
        grant('cn', 'minimax-code', [
          {'id': 'MiniMax-M4', 'outputs': ['text', 'image'], 'outputsSaid': true},
          {'id': 'MiniMax-Image', 'outputs': ['image'], 'outputsSaid': true},
          {'id': 'MiniMax-Speech', 'outputs': ['audio'], 'outputsSaid': true},
          // said to give nothing a chat reads
          {'id': 'MiniMax-Transcribe', 'outputsSaid': true},
          {'id': 'MiniMax-Hailuo-2.3', 'outputs': ['video']},
          {'id': 'Outputs-Unsaid'},
        ]),
      ],
      {},
      now,
    );
    expect(catalog.map((m) => m.bindings.single.nativeId), [
      'MiniMax-M4',
      'MiniMax-Image',
      'Outputs-Unsaid',
    ]);
  });

  test('a MiniMax plan window used up while credits are left keeps the account', () {
    // From 98% of a plan window on, MiniMax 0.2.18 marks the window aside
    // while credits are left: the account goes on to them.
    final plan = {
      'name': '5 hours',
      'used': 100,
      'resetsAt': '2026-12-11T05:00:00Z',
    };
    final week = {'name': '7 days', 'used': 40, 'resetsAt': '2026-12-14T05:00:00Z'};
    final credits = {
      'name': 'Credits',
      'used': 25,
      'amount': 25,
      'limit': 100,
      'unit': 'credits',
      'aside': true,
    };
    final going = {...plan, 'credits': true, 'aside': true};
    final quota = (List<Map<String, dynamic>> windows) =>
        pluginModelQuota({'windows': windows}, 'MiniMax-M4', now).status;
    expect(quota([going, credits]), ModelQuotaStatus.unknown);
    expect(quota([going, week, credits]), ModelQuotaStatus.available);
    // With none left the window is the plan's own, and used up stops the account.
    final spent = {...credits, 'used': 100, 'amount': 100};
    expect(quota([plan, spent]), ModelQuotaStatus.exhausted);
    final binding = (List<Map<String, dynamic>> windows) => pluginModelCatalog(
      [grant('cn', 'minimax-code', [{'id': 'MiniMax-M4'}], windows: windows)],
      {},
      now,
    ).single.bindings.single;
    expect(binding([going, credits]).available, isTrue);
    expect(binding([plan, spent]).available, isFalse);
  });

  test('Loomy video models stay out of discovery and image-only models are told apart', () {
    // Loomy 0.1.16 says what each listed model makes. Before, a video model
    // went as one that answers in text.
    final catalog = pluginModelCatalog(
      [
        grant('cn', 'loomy', [
          {'id': 'DeepSeek-V4.1-Flash', 'outputs': ['text']},
          {'id': 'seedream-4.0', 'outputs': ['image'], 'outputsSaid': true},
          {'id': 'seedance-2.0', 'outputs': ['video'], 'outputsSaid': true},
        ]),
      ],
      {},
      now,
    );
    expect(catalog.map((m) => m.bindings.single.nativeId), [
      'DeepSeek-V4.1-Flash',
      'seedream-4.0',
    ]);
    // Text connections take a binding only when it is not image-only.
    expect(catalog.map((m) => m.bindings.single.imageOnly), [false, true]);
    expect(catalog.map((m) => m.generatesImages), [false, true]);
  });
}
