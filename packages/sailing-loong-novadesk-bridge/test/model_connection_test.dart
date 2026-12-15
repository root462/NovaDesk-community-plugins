import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/novadesk_connection.dart';
import '../lib/model_connection.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import '../lib/plugin_model_catalog.dart';
import 'novadesk_fixture.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';

class _Models extends ChangeNotifier implements PluginModelService {
  @override
  bool get catalogFailed => false;
  @override
  bool catalogReady = true;
  @override
  bool enabled = true;
  @override
  String? error;
  @override
  bool running = true;
  @override
  Uri? get endpoint => running ? Uri.parse('http://127.0.0.1:3426') : null;
  @override
  List<PluginModelGrant> grants = [_grant('one'), _grant('two')];
  void changed() => notifyListeners();
  @override
  Set<String> get legacyKeys => {};
  @override
  bool routingConnected = false;
  @override
  Map<String, dynamic> routingSettings = {
    'version': 4,
    'published': {'deepseek-flash': true, 'deepseek-v4-pro': true},
  };
  String nativeListing() => _modelListing(this);
  @override
  Future<void> rememberPublishedOrder(List<String> ids) async {}
  @override
  List<PluginModel> get catalog =>
      pluginModelCatalog(grants, routingSettings, DateTime.now());
  @override
  Set<String> managedGroups = {};
  @override
  Future<void> saveManagedGroups(Set<String> value) async =>
      managedGroups = value;
  Future<void> Function()? beforeConnectionWrite;
  @override
  Future<void> markRoutingConnected() async {
    await beforeConnectionWrite?.call();
    routingConnected = true;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

PluginModelGrant _grant(
  String key, {
  String token = 'synthetic',
  String? error,
  List<Map<String, dynamic>> models = const [],
}) => PluginModelGrant(
  PluginAccount(
    key: key,
    active: true,
    facts: {'registrationId': key, 'provider': 'qoder'},
    models: models,
    error: error,
  ),
  token,
  true,
);

String _modelListing(PluginModelService models) =>
    models.catalog.where((m) => m.published).map((m) => m.publicId).join('\n');

Future<PluginModelService> _expiringModels(
  List<PluginAccount> sources, {
  required bool connected,
  String priority = 'modelOrder',
}) async {
  final accounts = WorkspaceFixtureAccounts();
  accounts.accounts
    ..clear()
    ..addAll(sources);
  final store = MemoryAccountStore('expiry')
    ..data = {
      'version': 4,
      'enabled': true,
      'routingConnected': connected,
      'grants': {
        for (final a in sources)
          a.key: {
            'registrationId': a.registrationId,
            'token': 'fixture-${a.key}',
            'enabled': true,
          },
      },
      'routing': {
        'version': 4,
        'autoPriority': priority,
        'published': {'deepseek-flash': true, 'deepseek-v4-pro': true},
      },
    };
  final models = PluginModelService(accounts: accounts, store: store, port: 0);
  await models.start();
  addTearDown(() async {
    await models.close();
    accounts.dispose();
  });
  return models;
}

String _listing(List<String> ids) {
  final value = novadeskPluginList(ids, spec: '/bridge');
  (value['providers'] as List).first['accountId'] = ids.firstOrNull;
  return jsonEncode(value);
}

void main() {
  test(
    'startup preserves saved NovaDesk groups until the catalog is known',
    () async {
      final models = _Models()
        ..catalogReady = false
        ..routingConnected = true
        ..managedGroups = {'previous'};
      final calls = <List<String>>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            calls.add(args);
            if (args.join(' ') == 'plugin list --json')
              return _listing(['one', 'two']);
            return '';
          },
        ),
      )..start();
      addTearDown(models.dispose);
      addTearDown(connection.dispose);
      await connection.connect();
      await Future<void>.delayed(const Duration(milliseconds: 250));
      expect(calls, isEmpty);
      expect(models.managedGroups, {'previous'});
      expect(connection.accountModelStatus, {'one': '正在读取模型', 'two': '正在读取模型'});
      models.catalogReady = true;
      models.changed();
      expect(connection.canConnect, isTrue);
      expect(connection.accountModelStatus, {
        'one': '尚未发现适用模型',
        'two': '尚未发现适用模型',
      });
      await connection.connect();
      expect(calls, isNotEmpty);
    },
  );

  test(
    'Auto changes priority using only credit spendable by each model',
    () async {
      final now = DateTime.now();
      final models = _Models()
        ..routingConnected = true
        ..grants = [
          for (final key in ['late', 'early', 'unknown'])
            PluginModelGrant(
              PluginAccount(
                key: key,
                active: true,
                facts: {'provider': 'qoder', 'registrationId': key},
                models: [
                  {'id': 'dfmodel'},
                  {'id': 'dmodel'},
                ],
                usage: {
                  'windows': [
                    if (key != 'unknown')
                      {
                        if (key == 'early') 'models': ['dmodel'],
                        'balance': 100,
                        'runsOut': 100,
                        'unit': 'credits',
                        'runsOutAt': now
                            .add(Duration(days: key == 'early' ? 1 : 7))
                            .toIso8601String(),
                      },
                  ],
                },
              ),
              'fixture',
              true,
            ),
        ];
      final order = <List<String>>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            if (args.first == 'models') return models.nativeListing();
            if (args.join(' ') == 'plugin list --json')
              return _listing(['late', 'early', 'unknown']);
            if (args.take(3).join(' ') == 'group set loongpass-auto') {
              final members = args
                  .singleWhere((arg) => arg.startsWith('models='))
                  .substring(7);
              order.add([
                for (final id in members.split(','))
                  id.replaceFirst('loongpass/accounts/', ''),
              ]);
            }
            return '';
          },
        ),
      );
      addTearDown(connection.dispose);
      addTearDown(models.dispose);
      connection.start();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      final byModel = models.catalog.map((m) => m.publicId).toList();
      expect(order.single, byModel);
      models.routingSettings = {
        ...models.routingSettings,
        'autoPriority': 'creditExpiry',
      };
      models.changed();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(order.last, [
        'early/qoder/dmodel',
        'late/qoder/dfmodel',
        'late/qoder/dmodel',
        'early/qoder/dfmodel',
        'unknown/qoder/dfmodel',
        'unknown/qoder/dmodel',
      ]);
      models.routingSettings = {
        ...models.routingSettings,
        'autoPriority': 'modelOrder',
      };
      models.changed();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(order.last, byModel);
    },
  );

  testWidgets(
    'a NovaDesk-only reorder updates the running Auto group and preview without opening a page',
    (tester) async {
      final models = _Models()
        ..routingConnected = true
        ..grants = [
          _grant(
            'one',
            models: [
              {'id': 'dfmodel'},
              {'id': 'dmodel'},
            ],
          ),
        ];
      final ids = models.catalog.map((m) => m.publicId).toList();
      var listed = ids;
      final autoWrites = <String>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            if (args.join(' ') == 'plugin list --json')
              return _listing(['one']);
            if (args.first == 'models') return listed.join('\n');
            if (args.take(3).join(' ') == 'group set loongpass-auto') {
              autoWrites.add(args.singleWhere((a) => a.startsWith('models=')));
            }
            return '';
          },
        ),
      );
      try {
        connection.start();
        await tester.pump(const Duration(milliseconds: 200));
        expect(autoWrites, ['models=${ids.join(',')}']);
        listed = ids.reversed.toList();
        await tester.pump(const Duration(minutes: 1));
        await tester.pump(const Duration(milliseconds: 200));
        expect(autoWrites.last, 'models=${listed.join(',')}');
        expect(connection.routing.preferred!.model.publicId, listed.first);
        listed = [];
        await tester.pump(const Duration(minutes: 1));
        await tester.pump(const Duration(milliseconds: 200));
        expect(connection.routing.candidates, isEmpty);
        expect(models.managedGroups.contains('loongpass-auto'), isFalse);
        expect(connection.accountModelStatus, {'one': '暂无可用路由'});
        final count = autoWrites.length;
        await tester.pump(const Duration(seconds: 1));
        expect(autoWrites.length, count);
      } finally {
        connection.dispose();
        models.dispose();
      }
    },
  );

  for (final (priority, secondModel) in [
    ('modelOrder', 'dfmodel'),
    ('creditExpiry', 'dmodel'),
  ])
    test('$priority advances at a partial expiry without new snapshots', () async {
      final now = DateTime.now();
      final models = await _expiringModels(
        [
          for (final (key, seconds) in [('one', 1), ('two', 30)])
            PluginAccount(
              key: key,
              active: true,
              facts: {'provider': 'qoder', 'registrationId': key},
              models: [
                {'id': key == 'one' ? 'dfmodel' : secondModel},
              ],
              usage: {
                'windows': [
                  {
                    'balance': 10,
                    'runsOut': 5,
                    'unit': 'credits',
                    'runsOutAt': now
                        .add(Duration(seconds: seconds))
                        .toIso8601String(),
                  },
                ],
              },
            ),
        ],
        connected: true,
        priority: priority,
      );
      final order = <String>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            if (args.first == 'models') return _modelListing(models);
            if (args.join(' ') == 'plugin list --json')
              return _listing(['one', 'two']);
            final target = priority == 'modelOrder'
                ? PluginModel.groupIdFor('deepseek-flash')
                : 'loongpass-auto';
            if (args.take(3).join(' ') == 'group set $target') {
              order.add(args.singleWhere((arg) => arg.startsWith('models=')));
            }
            return '';
          },
        ),
      );
      addTearDown(connection.dispose);
      connection.start();
      await Future<void>.delayed(const Duration(milliseconds: 350));
      expect(
        order.single,
        'models=loongpass/accounts/one/qoder/dfmodel,loongpass/accounts/two/qoder/$secondModel',
      );
      // No account notification and no read-triggered work across the boundary.
      await Future<void>.delayed(const Duration(milliseconds: 950));
      expect(
        order.last,
        'models=loongpass/accounts/two/qoder/$secondModel,loongpass/accounts/one/qoder/dfmodel',
      );
    });

  for (final connected in [true, false]) {
    test(
      'a single expiring candidate notifies an open preview (connected=$connected)',
      () async {
        final expires = DateTime.now().add(const Duration(seconds: 1));
        final models = await _expiringModels([
          PluginAccount(
            key: 'only',
            active: true,
            facts: {'provider': 'qoder', 'registrationId': 'only'},
            models: [
              {'id': 'dfmodel'},
            ],
            usage: {
              'windows': [
                {
                  'balance': 100,
                  'runsOut': 100,
                  'unit': 'credits',
                  'runsOutAt': expires.toIso8601String(),
                },
              ],
            },
          ),
        ], connected: connected);
        var groupWrites = 0;
        final connection = ModelConnection(
          models,
          '/bridge',
          client: NovaDeskConnection(
            run: (args, {input}) async {
              if (args.first == 'models') return _modelListing(models);
              if (args.join(' ') == 'plugin list --json') {
                return connected ? _listing(['only']) : '{}';
              }
              if (args.take(3).join(' ') == 'group set loongpass-auto')
                groupWrites++;
              return '';
            },
          ),
        );
        addTearDown(connection.dispose);
        final expired = Completer<void>();
        connection.addListener(() {
          if (!expired.isCompleted && connection.routing.preferred == null)
            expired.complete();
        });
        expect(
          connection.routing.preferred?.binding.expiry?.amount?.amount,
          100,
        );
        expect(connection.accountModelStatus, isEmpty);
        connection.start();
        await expired.future.timeout(const Duration(seconds: 3));
        expect(groupWrites, connected ? 1 : 0);
        expect(connection.accountModelStatus, {'only': '适用额度已用完或到期'});
      },
    );
  }

  test('startup restores routing for a saved pre-routing connection', () async {
    final models = _Models()
      ..grants = [
        _grant(
          'one',
          models: [
            {
              'id': 'dfmodel',
              'apiId': 'deepseek-v4.1-flash',
              'npm': '@ai-sdk/openai-compatible',
              'url': 'https://synthetic.invalid/v1',
            },
          ],
        ),
        _grant('new-account'),
      ];
    final commands = <List<String>>[];
    final applied = Completer<void>();
    var listings = 0;
    final connection = ModelConnection(
      models,
      '/bridge',
      client: NovaDeskConnection(
        run: (args, {input}) async {
          if (args.first == 'models') return models.nativeListing();
          commands.add(args);
          if (args.join(' ') == 'plugin list --json')
            return _listing(listings++ == 0 ? ['one'] : ['one', 'new-account']);
          if (args.length > 1 && args[1] == 'options') applied.complete();
          return '';
        },
      ),
    );
    addTearDown(connection.dispose);
    addTearDown(models.dispose);
    connection.start();
    await Future<void>.delayed(const Duration(milliseconds: 350));
    expect(models.routingConnected, isTrue);
    expect(applied.isCompleted, isTrue);
    final options = jsonDecode(
      commands.singleWhere((c) => c.length > 1 && c[1] == 'options').last,
    );
    expect(options['routes']['loongpass/auto'], 'group/loongpass-auto');
    expect(models.managedGroups, contains('loongpass-auto'));
    expect(connection.error, isNull);
    final count = commands.length;
    models.changed();
    await Future<void>.delayed(const Duration(milliseconds: 220));
    expect(commands.length, count);
  });

  test('startup leaves a new or unrelated connection unregistered', () async {
    final disabled = novadeskPluginList(['one'], spec: '/bridge');
    disabled['plugins'][0]['off'] = true;
    final superseded = novadeskPluginList(['one'], spec: '/bridge');
    superseded['loaded'][0]['servedBy'] = {'loongpass': '/other'};
    for (final output in [
      '[]',
      _listing(['other']),
      jsonEncode(disabled),
      jsonEncode(superseded),
      jsonEncode(novadeskPluginList(['one'], spec: '/other')),
    ]) {
      final models = _Models();
      final commands = <List<String>>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            commands.add(args);
            if (args.join(' ') == 'plugin list --json') return output;
            throw StateError('Startup may only read the existing connection');
          },
        ),
      );
      connection.start();
      await Future<void>.delayed(const Duration(milliseconds: 350));
      expect(models.routingConnected, isFalse);
      expect(commands, [
        ['plugin', 'list', '--json'],
      ]);
      expect(connection.error, isNull);
      connection.dispose();
      models.dispose();
    }
  });

  test('startup cannot adopt a connection after its grants change', () async {
    final models = _Models();
    final listing = Completer<String>();
    final commands = <List<String>>[];
    final connection = ModelConnection(
      models,
      '/bridge',
      client: NovaDeskConnection(
        run: (args, {input}) async {
          commands.add(args);
          return listing.future;
        },
      ),
    );
    addTearDown(connection.dispose);
    addTearDown(models.dispose);
    connection.start();
    await Future<void>.delayed(const Duration(milliseconds: 200));
    models.grants = [_grant('replacement')];
    models.changed();
    listing.complete(_listing(['one', 'two']));
    await Future<void>.delayed(const Duration(milliseconds: 220));
    expect(models.routingConnected, isFalse);
    expect(commands, everyElement(['plugin', 'list', '--json']));
  });

  test(
    'stopped service and disposal prevent startup connection writes',
    () async {
      final models = _Models()..running = false;
      final listing = Completer<String>();
      final commands = <List<String>>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            commands.add(args);
            return listing.future;
          },
        ),
      );
      addTearDown(models.dispose);
      connection.start();
      await Future<void>.delayed(const Duration(milliseconds: 220));
      expect(commands, isEmpty);
      models.running = true;
      models.changed();
      await Future<void>.delayed(const Duration(milliseconds: 220));
      connection.dispose();
      listing.complete(_listing(['one', 'two']));
      await Future<void>.delayed(Duration.zero);
      expect(models.routingConnected, isFalse);
      expect(commands, [
        ['plugin', 'list', '--json'],
      ]);
    },
  );

  testWidgets(
    'startup retries after a transient connection intent write failure',
    (tester) async {
      final models = _Models();
      var writes = 0;
      models.beforeConnectionWrite = () async {
        if (writes++ == 0) throw StateError('transient store failure');
      };
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async =>
              args.contains('--json') ? _listing(['one', 'two']) : '',
        ),
      );
      addTearDown(connection.dispose);
      addTearDown(models.dispose);
      connection.start();
      await tester.pump(const Duration(milliseconds: 150));
      expect(connection.error, ModelConnectionFailure.saveFailed);
      expect(models.routingConnected, isFalse);
      await tester.pump(const Duration(seconds: 30));
      expect(models.routingConnected, isTrue);
      expect(connection.error, isNull);
    },
  );

  test(
    'startup rechecks disposal and source after saving connection intent',
    () async {
      for (final dispose in [false, true]) {
        final models = _Models();
        final saving = Completer<void>();
        final started = Completer<void>();
        models.beforeConnectionWrite = () {
          started.complete();
          return saving.future;
        };
        final commands = <List<String>>[];
        final connection = ModelConnection(
          models,
          '/bridge',
          client: NovaDeskConnection(
            run: (args, {input}) async {
              commands.add(args);
              return args.contains('--json') ? _listing(['one', 'two']) : '';
            },
          ),
        );
        connection.start();
        await started.future;
        if (dispose) {
          connection.dispose();
        } else {
          models.grants = [_grant('replacement')];
          models.changed();
        }
        saving.complete();
        await Future<void>.delayed(Duration.zero);
        expect(commands, [
          ['plugin', 'list', '--json'],
        ]);
        if (!dispose) connection.dispose();
        models.dispose();
      }
    },
  );

  test(
    'connected routing follows owner events and coalesces updates during sync',
    () async {
      final models = _Models()..routingConnected = true;
      final commands = <List<String>>[];
      final firstOptions = Completer<String>();
      final client = NovaDeskConnection(
        run: (args, {input}) async {
          commands.add(args);
          if (args.join(' ') == 'plugin list --json')
            return _listing(['one', 'two']);
          if (args.length > 1 &&
              args[1] == 'options' &&
              commands.where((c) => c.length > 1 && c[1] == 'options').length ==
                  1) {
            return firstOptions.future;
          }
          return '';
        },
      );
      final connection = ModelConnection(models, '/bridge', client: client)
        ..start();
      addTearDown(connection.dispose);
      addTearDown(models.dispose);
      await Future<void>.delayed(const Duration(milliseconds: 220));
      expect(connection.busy, isTrue);
      models.grants = [_grant('one', token: 'replacement')];
      models.changed();
      firstOptions.complete('');
      await Future<void>.delayed(const Duration(milliseconds: 350));
      expect(connection.busy, isFalse);
      expect(connection.error, isNull);
      expect(
        commands.where((c) => c.length > 1 && c[1] == 'options'),
        hasLength(2),
      );
      expect(commands.where((c) => c.first == 'healthcheck'), isEmpty);
      final count = commands.length;
      models.changed();
      await Future<void>.delayed(const Duration(milliseconds: 220));
      expect(commands.length, count);
      models.grants = [
        _grant('one', token: 'replacement', error: 'authorization_required'),
      ];
      models.changed();
      await Future<void>.delayed(const Duration(milliseconds: 220));
      expect(connection.selectedAccounts, 0);
      expect(
        commands.where((c) => c.length > 1 && c[1] == 'options'),
        hasLength(3),
      );
    },
  );
  test(
    'closing during connection does not start a new diagnostic process',
    () async {
      final models = _Models();
      final saved = Completer<String>();
      final commands = <String>[];
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            commands.add(args.join(' '));
            return args.contains('--json') ? saved.future : '';
          },
        ),
      );
      addTearDown(models.dispose);
      final connecting = connection.connect();
      await Future<void>.delayed(Duration.zero);
      connection.dispose();
      saved.complete(_listing(['one', 'two']));
      await connecting;
      expect(commands.where((c) => c == 'healthcheck'), isEmpty);
      // Installation discovery and post-login ownership verification belong to
      // the explicit connection; disposal must not add a healthcheck.
      expect(commands.where((c) => c == 'plugin list --json'), hasLength(2));
    },
  );
  testWidgets('only routing changes resync NovaDesk when balances are observed', (tester) async {
    final models = _Models()..routingConnected = true;
    PluginModelGrant seat(num remaining) => PluginModelGrant(
      PluginAccount(
        key:'one', active:true, facts:{'provider':'qoder','registrationId':'one'},
        models:[{'id':'dfmodel'}],
        usage:{'windows':[{'balance':remaining,'unit':'credits'}]},
      ), 'synthetic', true,
    );
    models.grants = [seat(5)];
    final writes = <List<String>>[];
    final connection=ModelConnection(models,'/bridge',client:NovaDeskConnection(
      run:(args,{input})async{
        if(args.join(' ')=='plugin list --json')return _listing(['one']);
        if(args.first=='models')return models.nativeListing();
        if(args.first=='group'|| args.take(2).join(' ')=='provider models')writes.add(args);
        return '';
      },
    ))..start();
    try{
      await tester.pump(const Duration(milliseconds:200));
      expect(writes,isNotEmpty);
      writes.clear();models.grants=[seat(4)];models.changed();
      await tester.pump(const Duration(milliseconds:200));
      expect(writes,isEmpty);
      models.grants=[seat(0)];models.changed();await tester.pump(const Duration(milliseconds:200));
      expect(writes,isNotEmpty);
      expect(connection.routing.groups,isEmpty);
    }finally{connection.dispose();models.dispose();}
  });

  test('snapshots are explicit and invalidated by grants, not balance notifications', () async {
    final models = _Models();
    var calls = 0;
    final connection = ModelConnection(
      models,
      '/bridge',
      client: NovaDeskConnection(
        run: (args, {input}) async {
          calls++;
          return args.first == 'healthcheck' ? '' : _listing(['one']);
        },
      ),
    );
    addTearDown(models.dispose);
    addTearDown(connection.dispose);
    expect(calls, 0);
    expect(connection.inspection, isNull);
    await connection.check();
    expect(connection.savedAccounts, 1);
    expect(connection.selectedAccounts, 2);
    expect(connection.checkedAt, isNotNull);
    models.changed();
    expect(connection.inspection, isNotNull);
    expect(calls, 2);
    models.grants = [_grant('one', token: 'new-registration')];
    models.changed();
    expect(connection.inspection, isNull);
    expect(connection.checkedAt, isNull);
    expect(calls, 2);
  });

  test('an in-flight result cannot certify changed accounts; duplicate check is coalesced', () async {
    final models = _Models();
    final pending = Completer<String>();
    var calls = 0;
    final connection = ModelConnection(
      models,
      '/bridge',
      client: NovaDeskConnection(
        run: (args, {input}) async {
          calls++;
          return args.first == 'healthcheck' ? '' : pending.future;
        },
      ),
    );
    addTearDown(models.dispose);
    addTearDown(connection.dispose);
    final check = connection.check();
    await Future<void>.delayed(Duration.zero);
    await connection.check();
    expect(connection.busy, isTrue);
    expect(calls, 2);
    models.running = false;
    models.changed();
    pending.complete(_listing(['one', 'two']));
    await check;
    expect(connection.inspection, isNull);
    expect(connection.error, ModelConnectionFailure.changed);
    expect(connection.busy, isFalse);
  });

  test(
    'save failure is recoverable and disposal suppresses late results',
    () async {
      final models = _Models();
      var fail = true;
      final pending = Completer<String>();
      final connection = ModelConnection(
        models,
        '/bridge',
        client: NovaDeskConnection(
          run: (args, {input}) async {
            if (fail) throw StateError('private upstream details');
            return args.first == 'healthcheck' ? '' : pending.future;
          },
        ),
      );
      addTearDown(models.dispose);
      await connection.connect();
      expect(connection.error, ModelConnectionFailure.saveFailed);
      fail = false;
      final check = connection.check();
      await Future<void>.delayed(Duration.zero);
      connection.dispose();
      pending.complete(_listing(['one']));
      await check;
      expect(connection.inspection, isNull);
    },
  );
}
