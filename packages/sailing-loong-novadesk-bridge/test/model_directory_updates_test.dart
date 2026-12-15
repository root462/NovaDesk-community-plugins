import 'dart:convert';
import 'dart:io';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/model_directory_seed.g.dart';
import '../lib/model_directory_updates.dart';
import '../lib/model_names.dart';
import '../lib/official_model_directory.dart';
import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';

void main() {
  test('signed updates reach publication controls and retain the verified offline directory', () async {
    final seed = OfficialModelDirectory.bundled;
    final signer = Ed25519();
    final keys = await signer.newKeyPair();
    final publicKey = base64Url.encode((await keys.extractPublicKey()).bytes);
    final dir = await Directory.systemTemp.createTemp('loongpass-directory-');
    addTearDown(() => dir.delete(recursive: true));
    final cache = File('${dir.path}/catalog.json');
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final uri = Uri.parse(
      'http://127.0.0.1:${server.port}/catalog/v1/models.json',
    );
    var body = '';
    var signature = '';
    var etag = '"2"';
    var requests = 0;
    var signatureRequests = 0;
    var unavailable = false;
    String? validator;
    server.listen((r) async {
      if (unavailable) {
        r.response.statusCode = 503;
      } else if (r.uri.path.endsWith('.sig')) {
        signatureRequests++;
        r.response.write(signature);
      } else {
        requests++;
        validator = r.headers.value(HttpHeaders.ifNoneMatchHeader);
        if (etag == validator) {
          r.response.statusCode = HttpStatus.notModified;
        } else {
          r.response.headers.set(HttpHeaders.etagHeader, etag);
          r.response.write(body);
        }
      }
      await r.response.close();
    });
    Future<void> serve(int revision, {String name = 'sample-v2'}) async {
      final data = jsonDecode(bundledModelDirectoryJson) as Map;
      data['revision'] = revision;
      data['publishers']['stepfun']['models'].add(name);
      data['aliases']['workbuddy']['reviewed-slot'] = name;
      body = jsonEncode(data);
      signature = base64.encode(
        (await signer.sign(utf8.encode(body), keyPair: keys)).bytes,
      );
    }

    await serve(seed.revision + 1);
    final updates = ModelDirectoryUpdates(
      cache,
      endpoint: uri,
      publicKey: publicKey,
    );
    final accounts = WorkspaceFixtureAccounts();
    final local = PluginAccount(
      key: 'local',
      facts: {'provider': 'workbuddy', 'registrationId': 'local'},
      active: true,
      models: [
        {'id': 'reviewed-slot', 'apiId': 'reviewed-slot'},
      ],
      usage: {},
    );
    accounts.accounts
      ..clear()
      ..add(local);
    final service = PluginModelService(
      accounts: accounts,
      store: MemoryAccountStore('models'),
      directory: updates,
      port: 0,
    );
    addTearDown(accounts.dispose);
    addTearDown(updates.dispose);
    addTearDown(service.close);
    await service.start();
    expect(service.catalog.single.official, false);
    await updates.start();
    expect(await updates.refresh(), true);
    expect(requests, 1);
    expect(service.catalog.single.id, 'sample-v2');
    expect(service.catalog.single.official, true);
    expect(service.catalog.single.published, false);
    expect(
      service.catalog.single.bindings.single.native['apiId'],
      'reviewed-slot',
    );
    expect(accounts.refreshes, 0);
    expect(
      officialModelId('trae-cn', {
        'id': 'reviewed-slot',
      }, directory: updates.value),
      isNull,
    );
    await service.setModelPublished('sample-v2', true);
    expect(service.catalog.single.published, true);
    expect(await updates.refresh(), true);
    expect(validator, '"2"');
    expect(signatureRequests, 1);

    etag = '"3"';
    final lastGood = await cache.readAsBytes();
    await serve(seed.revision + 2);
    signature = base64.encode(List.filled(64, 0));
    expect(await updates.refresh(), false);
    await serve(seed.revision);
    expect(await updates.refresh(), false);
    await serve(seed.revision + 1, name: 'different');
    expect(await updates.refresh(), false);
    expect(await cache.readAsBytes(), lastGood);
    expect(service.catalog.single.id, 'sample-v2');

    unavailable = true;
    final offline = ModelDirectoryUpdates(
      cache,
      endpoint: uri,
      publicKey: publicKey,
    );
    addTearDown(offline.dispose);
    await offline.start();
    expect(await offline.refresh(), false);
    expect(
      offline.value.resolve('reviewed-slot', provider: 'workbuddy'),
      'sample-v2',
    );
    final tampered = jsonDecode(await cache.readAsString()) as Map;
    tampered['document'] = base64.encode(utf8.encode(body));
    await cache.writeAsString(jsonEncode(tampered));
    final clean = ModelDirectoryUpdates(
      cache,
      endpoint: uri,
      publicKey: publicKey,
    );
    addTearDown(clean.dispose);
    await clean.start();
    expect(clean.value.revision, seed.revision);
    expect(await clean.refresh(), false);

    final damagedHeader = jsonDecode(utf8.decode(lastGood)) as Map;
    damagedHeader['etag'] = 'invalid\r\nheader';
    await cache.writeAsString(jsonEncode(damagedHeader));
    unavailable = false;
    etag = '"4"';
    await serve(seed.revision + 2);
    final recovered = ModelDirectoryUpdates(
      cache,
      endpoint: uri,
      publicKey: publicKey,
    );
    addTearDown(recovered.dispose);
    await recovered.start();
    expect(await recovered.refresh(), true);
    expect(validator, isNull);
    expect(recovered.value.revision, seed.revision + 2);
  });
}
