import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../lib/managed_app.dart';
import '../lib/plugin_credentials.dart';
import '../lib/plugin_runtime.dart';
import '../lib/retired_apps.dart';
import 'memory_account_store.dart';
import 'temp_directory.dart';

void main() {
  test('supported regions are independent of historical registrations', () {
    expect(
      ManagedApp.values.map((a) => a.name),
      unorderedEquals([
        'minimaxCn',
        'minimax',
        'workbuddy',
        'traeCn',
        'loomy',
        'codex',
        'zcode',
        'cloudflare',
        'inkstone',
      ]),
    );
    expect(
      ManagedApp.values
          .expand((a) => a.nativeProviders)
          .where(retiredProviders.contains),
      isEmpty,
    );
  });

  test(
    'private browser sessions move once, leaving unrelated directories alone',
    () async {
      final root = await createTestTempDir('retirement-');
      final backup = await createTestTempDir('archive-');
      final profiles = Directory('${root.path}/browser-accounts');
      for (final id in ['dumate', 'future']) {
        await Directory('${profiles.path}/$id').create(recursive: true);
      }
      for (var i = 0; i < 2; i++) {
        await archiveRetiredProfiles(root.path, backup.path);
      }
      expect(await Directory('${profiles.path}/future').exists(), isTrue);
      expect(await Directory('${profiles.path}/dumate').exists(), isFalse);
      final archived = await backup.list().single;
      expect(await Directory('${archived.path}/dumate').exists(), isTrue);
    },
  );

  test('native retirement backs up first, recovers after interruption and preserves all other providers', () async {
    final root = await createTestTempDir('loongpass-retirement-');
    final runtime = await PluginRuntime.start(
      executable: Platform.environment['LOONGPASS_BUN'] ?? 'bun',
      hostPath: File('runtime/vendor/novadesk/host.js').absolute.path,
      launcherPath: File('runtime/launcher.mjs').absolute.path,
      directory: root.path,
      plugins: [],
    );
    addTearDown(runtime.close);
    final credentials = PluginCredentials(runtime);
    final facts = MemoryAccountStore('facts');
    final models = MemoryAccountStore('models');
    final backup = MemoryAccountStore('backup');
    final all = [
      'qiniu#old',
      'qoder-cn',
      'loomy#one',
      'future#two',
      'qiniutest',
    ];
    final kept = all.skip(2).toList();
    String owner(String key) =>
        jsonEncode([key.split('#').first, 'cn', 'same-uid']);
    for (final key in all) {
      await runtime.call('import', {
        'provider': key.split('#').first,
        'key': key,
        'auth': {'type': 'api', 'key': 'synthetic-$key'},
      });
    }
    facts.data = {
      'accounts': {
        for (final k in all) k: {'provider': k.split('#').first},
      },
      for (final field in ['expiryHistory', 'rewards'])
        field: {
          for (final k in all) owner(k): {'value': 5},
        },
    };
    models.data = {
      'grants': {
        for (final k in all) k: {'token': 'token-$k'},
      },
      'legacyKeys': ['token-qoder-cn', 'token-loomy#one'],
      'routing': {
        'order': ['qiniu/conatus-free', 'deepseek-flash'],
        'published': {'qiniu/conatus-free': true, 'deepseek-flash': true},
        'applications': {'qiniu': {}, 'loomy': {}},
      },
      'managedGroups': ['keep-until-synchronized'],
    };
    Future<void> run() => retireApps(
      runtime: runtime,
      facts: facts,
      models: models,
      backup: backup,
    );
    backup.beforeWrite = () async => throw StateError('no space');
    await expectLater(run(), throwsStateError);
    expect((await credentials.all()).keys, unorderedEquals(all));
    expect(facts.revision, 0);
    expect(models.revision, 0);
    backup.beforeWrite = null;
    facts.beforeWrite = () async => throw StateError('interrupted');
    await expectLater(run(), throwsStateError);
    expect((await credentials.all()).keys, unorderedEquals(kept));
    facts.beforeWrite = null;
    await run();
    expect(facts.data['accounts'].keys, unorderedEquals(kept));
    for (final field in ['expiryHistory', 'rewards']) {
      expect(facts.data[field].keys, unorderedEquals(kept.map(owner)));
    }
    expect(models.data['grants'].keys, unorderedEquals(kept));
    expect(models.data['legacyKeys'], ['token-loomy#one']);
    expect(models.data['routing']['order'], ['deepseek-flash']);
    expect(models.data['routing']['published'], {'deepseek-flash': true});
    expect(models.data['routing']['applications'], {'loomy': {}});
    expect(models.data['managedGroups'], ['keep-until-synchronized']);
    expect(
      backup.data['retiredApps']['auth'].keys,
      unorderedEquals(all.take(2)),
    );
    expect(
      backup.data['retiredApps']['rewards'].keys,
      unorderedEquals(all.take(2).map(owner)),
    );
    final before = (facts.revision, models.revision, backup.revision);
    await run();
    expect((facts.revision, models.revision, backup.revision), before);
  });
}
