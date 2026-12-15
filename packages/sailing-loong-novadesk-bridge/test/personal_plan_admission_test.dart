import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../lib/personal_plan_schedule.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import '../lib/plugin_runtime.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';
import 'temp_directory.dart';

class _LoopbackHttp extends HttpOverrides {}

class _Accounts extends WorkspaceFixtureAccounts {
  _Accounts({String credential = 'api'}) {
    accounts
      ..clear()
      ..add(
        PluginAccount(
          key: 'paid',
          active: true,
          usesApiKey: credential == 'api',
          facts: {
            'provider': 'zcode',
            'uid': 'owner',
            'registrationId': 'saved-key',
          },
          models: [
            {
              'id': 'GLM-5.3',
              'apiId': 'GLM-5.3',
              'npm': 'fixture',
              'url': 'https://fixture.invalid/v1',
            },
          ],
        ),
      );
  }

  void Function()? onVerify;
  @override
  late PluginRuntime runtime;
  @override
  Future<void> verifyCredential(String key) async => onVerify?.call();
}

void main() {
  final night = PersonalPlanSchedule.daily(startMinute: 1260, endMinute: 360);
  test('the native commercial endpoint checks the saved window immediately before sending', () async {
    final directory = await createTestTempDir('loongpass-personal-hours-');
    final entry = File('${directory.path}/fixture-host.mjs');
    final host = File('runtime/vendor/novadesk/host.js').absolute.uri;
    await entry.writeAsString('''
globalThis.fetch = async () => Response.json({transport: "isolated fixture"});
await import(${jsonEncode(host.toString())});
''');
    final plugin = File('${directory.path}/commercial.mjs');
    await plugin.writeAsString('''
export const CommercialFixture = async () => ({
  config: async cfg => { cfg.provider = {zcode: {name: "Fixture", api: "https://fixture.invalid/v1", models: {}}}; },
  auth: {provider: "zcode", methods: [], loader: async () => ({
    fetch: async (_, init) => {
      Date.now = () => Number(new Headers(init.headers).get("x-fixture-clock"));
      return fetch("https://open.bigmodel.cn/api/anthropic/v1/messages", init);
    },
  })},
});
''');
    final runtime = await PluginRuntime.start(
      executable: Platform.environment['LOONGPASS_BUN'] ?? 'bun',
      hostPath: entry.path,
      launcherPath: File('runtime/launcher.mjs').absolute.path,
      directory: directory.path,
      plugins: [
        {'spec': 'commercial-fixture', 'target': plugin.path},
      ],
    );
    final accounts = _Accounts(credential: 'oauth')..runtime = runtime;
    var now = DateTime.utc(2026, 12, 4, 12, 59, 59);
    final service = PluginModelService(
      accounts: accounts,
      store: MemoryAccountStore('mixed'),
      port: 0,
      now: () => now,
    );
    final client = _LoopbackHttp().createHttpClient(null);
    try {
      await runtime.call('import', {
        'provider': 'zcode',
        'key': 'paid',
        'auth': {
          'type': 'oauth',
          'uid': 'owner',
          'accountId': 'owner',
          'access': 'fake',
          'refresh': '',
          'expires': 0,
        },
      });
      await service.start();
      await service.setModelPublished('glm-5.3', true);
      await service.enable('paid', true);
      await service.setEnabled(true);
      await service.setPersonalPlanSchedule(night);
      Future<(int, Map)> send(DateTime dispatch) async {
        final request = await client.postUrl(
          service.endpoint!.resolve('/plugin/fetch'),
        );
        request.headers.set(
          'authorization',
          'Bearer ${service.grants.single.token}',
        );
        request.write(
          jsonEncode({
            'model': 'GLM-5.3',
            'method': 'POST',
            'npm': 'fixture',
            'url': 'https://fixture.invalid/v1/messages',
            'headers': {
              'x-fixture-clock': dispatch.millisecondsSinceEpoch.toString(),
            },
            'session': 'isolated',
            'body': base64Encode(utf8.encode('{}')),
          }),
        );
        final response = await request.close();
        return (
          response.statusCode,
          jsonDecode(await response.transform(utf8.decoder).join()) as Map,
        );
      }

      expect((await send(now)).$2['error']['type'], 'personal_plan_closed');
      now = DateTime.utc(2026, 12, 4, 13);
      expect((await send(now)).$2['transport'], 'isolated fixture');
      now = DateTime.utc(2026, 12, 4, 21, 59, 59);
      final closed = await send(DateTime.utc(2026, 12, 4, 22));
      expect(closed.$1, 403);
      expect(closed.$2['error']['type'], 'personal_plan_closed');
      await service.setPersonalPlanSchedule(
        const PersonalPlanSchedule.closed(),
      );
      expect((await send(now)).$1, 403);
      // A team seat uses a separate subscription on the same commercial host.
      await runtime.call('import', {
        'provider': 'zcode',
        'key': 'paid',
        'auth': {
          'type': 'oauth',
          'uid': 'owner',
          'accountId': 'owner',
          'access': 'fake-team',
          'expires': 0,
          'refresh': jsonEncode({
            'org': 'fixture-org',
            'project': 'fixture-project',
          }),
        },
      });
      expect((await send(now)).$2['transport'], 'isolated fixture');
      await service.setPersonalPlanSchedule(
        const PersonalPlanSchedule.allDay(),
      );
      expect((await send(now)).$2['transport'], 'isolated fixture');
    } finally {
      client.close(force: true);
      await service.close();
      await runtime.close();
      accounts.dispose();
    }
  });
  testWidgets(
    'catalog opens and closes a Coding Plan key with no settings page open',
    (tester) async {
      final clock = tester.binding.clock;
      final origin = clock.now();
      final accounts = _Accounts();
      final service = PluginModelService(
        accounts: accounts,
        store: MemoryAccountStore('hours'),
        now: () => DateTime.utc(
          2026,
          12,
          4,
          12,
          59,
          59,
        ).add(clock.now().difference(origin)),
      );
      try {
        await service.start();
        await service.enable('paid', true);
        await service.setPersonalPlanSchedule(night);
        expect(service.catalog.single.availableAccounts, 0);
        await tester.pump(const Duration(seconds: 1));
        expect(service.catalog.single.availableAccounts, 1);
        await tester.pump(const Duration(hours: 9));
        expect(service.catalog.single.availableAccounts, 0);
        expect(service.grants.single.enabled, isTrue);
        expect(accounts.refreshes, 0);
      } finally {
        await service.close();
        accounts.dispose();
      }
    },
  );

  test('a pending local request is denied if the paid window closes during authorization', () async {
    var now = DateTime.utc(2026, 12, 4, 21, 59, 59);
    final accounts = _Accounts()
      ..onVerify = () => now = DateTime.utc(2026, 12, 4, 22);
    final service = PluginModelService(
      accounts: accounts,
      store: MemoryAccountStore('hours'),
      port: 0,
      now: () => now,
    );
    final client = _LoopbackHttp().createHttpClient(null);
    try {
      await service.start();
      await service.setModelPublished('glm-5.3', true);
      await service.enable('paid', true);
      await service.setEnabled(true);
      await service.setPersonalPlanSchedule(night);
      expect(service.catalog.single.availableAccounts, 1);
      final request = await client.postUrl(
        service.endpoint!.resolve('/plugin/fetch'),
      );
      request.headers.set(
        'authorization',
        'Bearer ${service.grants.single.token}',
      );
      request.write(
        jsonEncode({
          'model': 'GLM-5.3',
          'method': 'POST',
          'npm': 'fixture',
          'url': 'https://fixture.invalid/v1/messages',
          'headers': {},
          'session': 'local-only',
          'body': base64Encode(utf8.encode('{"model":"GLM-5.3"}')),
        }),
      );
      final response = await request.close();
      expect(response.statusCode, 429);
      expect(
        jsonDecode(await response.transform(utf8.decoder).join())['error'],
        'personal_plan_closed',
      );
    } finally {
      client.close(force: true);
      await service.close();
      accounts.dispose();
    }
  });
}
