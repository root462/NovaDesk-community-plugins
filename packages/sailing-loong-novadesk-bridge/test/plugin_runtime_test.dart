import 'dart:convert';
import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../lib/plugin_runtime.dart';
import 'temp_directory.dart';

void main() {
  late Directory directory;
  PluginRuntime? runtime;

  Future<PluginRuntime> open({
    String? refreshURL,
    String? callbackURL,
  }) => PluginRuntime.start(
    executable: Platform.environment['LOONGPASS_BUN'] ?? 'bun',
    hostPath: File('runtime/vendor/novadesk/host.js').absolute.path,
    launcherPath: File('runtime/launcher.mjs').absolute.path,
    directory: directory.path,
    plugins: [
      {
        'spec': 'fixture',
        'target': File('test/fixtures/native_plugin.mjs').absolute.path,
        'options': {'refreshURL': refreshURL, 'callbackURL': callbackURL},
      },
    ],
  );

  Future<void> importAccount(String id) => runtime!.call('import', {
    'provider': 'fixture',
    'key': 'fixture#$id',
    'auth': {
      'type': 'oauth',
      'access': 'fake-$id',
      'refresh': '',
      'expires': 0,
      'accountId': 'same display name',
      'uid': id,
    },
  });

  Map<String, Object?> request(String path, {String account = 'a'}) => {
    'provider': 'fixture',
    'account': 'fixture#$account',
    'model': 'fixture-model',
    'npm': '@ai-sdk/openai-compatible',
    'url': 'https://fixture.invalid/$path',
    'method': 'POST',
    'headers': <String, String>{},
    'session': 'same-session',
    'body': base64Encode(
      utf8.encode(
        '{"model":"fixture-model","messages":[{"role":"user","content":"hi"}]}',
      ),
    ),
  };

  setUp(() async {
    directory = await createTestTempDir('loongpass-plugin-test-');
    addTearDown(() async {
      await runtime?.close();
      runtime = null;
    });
  });

  test('the packaged MiniMax host exposes code expiry and accepts a new authorization attempt', () async {
    final issuer = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => issuer.close(force: true));
    var attempts = 0;
    issuer.listen((request) async {
      attempts++;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'device_code': 'fixture-device-$attempts',
          'user_code': 'fixture-user-$attempts',
          'verification_uri': 'https://fixture.invalid/verify/$attempts',
          'expires_in': attempts == 1 ? 0 : 300,
        }),
      );
      await request.response.close();
    });
    final upstream = File('runtime/vendor/plugins/minimax/index.mjs')
        .absolute
        .uri;
    final plugin = File('${directory.path}/minimax.mjs');
    await plugin.writeAsString('''
import { MiniMaxCodeGlobalAuthPlugin, _internal } from ${jsonEncode(upstream.toString())}
_internal.SITES['minimax-code-global'].account = 'http://127.0.0.1:${issuer.port}'
export { MiniMaxCodeGlobalAuthPlugin }
''');
    runtime = await PluginRuntime.start(
      executable: Platform.environment['LOONGPASS_BUN'] ?? 'bun',
      hostPath: File('runtime/vendor/novadesk/host.js').absolute.path,
      launcherPath: File('runtime/launcher.mjs').absolute.path,
      directory: directory.path,
      plugins: [
        {'spec': 'fixture', 'target': plugin.path},
      ],
    );
    Future<Map> begin() async => await runtime!.call('authorize', {
      'provider': 'minimax-code-global',
      'method': 0,
      'account': 'new',
    }) as Map;
    final first = await begin();
    expect(first['deviceCodeExpiresAt'], isA<int>());
    expect(await runtime!.call('callback', {'session': first['session']}), {
      'ok': false,
      'error': 'authorization_code_expired',
    });
    final before = DateTime.now().millisecondsSinceEpoch;
    final next = await begin();
    // Expiry is computed in the Bun host process; allow cross-process clock skew.
    const clockSkewMs = 1000;
    expect(
      next['deviceCodeExpiresAt'],
      inInclusiveRange(
        before + 300000 - clockSkewMs,
        DateTime.now().millisecondsSinceEpoch + 300000 + clockSkewMs,
      ),
    );
    expect(next['url'], 'https://fixture.invalid/verify/2');
    expect(attempts, 2);
  });

  test(
    'cancelled native authorization never publishes a late credential',
    () async {
      final vendor = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => vendor.close(force: true));
      runtime = await open(
        callbackURL: 'http://127.0.0.1:${vendor.port}/callback',
      );
      final started = await runtime!.call('authorize', {
        'provider': 'fixture',
        'method': 0,
      }) as Map;
      final cancel = Completer<void>();
      final result = runtime!.call('callback', {
        'session': started['session'],
      }, cancellation: cancel.future);
      final rejected = expectLater(
        result,
        throwsA(
          isA<PluginRuntimeFailure>().having(
            (error) => error.code, 'code', 'request_cancelled',
          ),
        ),
      );
      final pendingCallback = await vendor.first;
      try {
        cancel.complete();
        await rejected;
        // The host processes stdin in order. Wait until it has received the abort
        // before letting the vendor return its successful authorization.
        await runtime!.call('providers', {});
      } finally {
        await pendingCallback.response.close();
      }
      await runtime!.close();
      final file = File('${directory.path}/plugin-auth.json');
      expect(
        await file.exists() ? jsonDecode(await file.readAsString()) : {},
        isEmpty,
      );
    },
  );

  test(
    'failed plugin initialization cannot expose a partially loaded host',
    () async {
      PluginRuntime? broken;
      try {
        await expectLater(
          () async => broken = await PluginRuntime.start(
            executable: Platform.environment['LOONGPASS_BUN'] ?? 'bun',
            hostPath: File('runtime/vendor/novadesk/host.js').absolute.path,
            launcherPath: File('runtime/launcher.mjs').absolute.path,
            directory: directory.path,
            plugins: [
              {'spec': 'missing', 'target': '${directory.path}/missing.mjs'},
            ],
          ),
          throwsA(isA<PluginRuntimeFailure>()),
        );
      } finally {
        await broken?.close();
      }
    },
  );

  test('one host owns a credential directory until it exits', () async {
    runtime = await open();
    PluginRuntime? second;
    try {
      await expectLater(
        () async => second = await open(),
        throwsA(isA<PluginRuntimeFailure>()),
      );
    } finally {
      await second?.close();
    }
    await runtime!.close();
    runtime = await open();
    await importAccount('a');
    expect(await runtime!.call('providers', {}), isNotEmpty);
  });

  test(
    'native account imports survive restart without merging same-name users',
    () async {
      runtime = await open();
      for (final id in ['a', 'b']) {
        await importAccount(id);
      }
      await runtime!.close();
      runtime = await open();
      final rows = await runtime!.call('providers', {}) as List;
      final accounts = (rows.single as Map)['accounts'] as List;
      expect(accounts.map((a) => a['key']), ['fixture#a', 'fixture#b']);
      final saved = jsonDecode(
        await File('${directory.path}/plugin-auth.json').readAsString(),
      ) as Map;
      expect(saved['fixture#a']['access'], 'fake-a');
      expect(saved['fixture#b']['access'], 'fake-b');
    },
  );

  test('native fetch uses each account and chat headers while another stream waits', () async {
    runtime = await open();
    await importAccount('a');
    await importAccount('b');
    final waiting = runtime!.fetch(request('hang'));
    await waiting.response;
    final answer = await runtime!.fetch(request('echo', account: 'b')).response;
    final body = jsonDecode(await utf8.decoder.bind(answer.body).join()) as Map;
    expect(body['access'], 'fake-b');
    expect(body['authorization'], 'Bearer fake-b');
    expect(body['session'], 'same-session');
    expect(body['body']['messages'], [
      {'role': 'user', 'content': 'hi'},
    ]);
    await waiting.cancel();
    final stats = await runtime!.fetch(request('stats')).response;
    expect(
      jsonDecode(await utf8.decoder.bind(stats.body).join())['aborted'],
      1,
    );
  });

  test(
    'the host keeps the WorkBuddy chat state inside its private directory',
    () async {
      runtime = await open();
      await importAccount('a');
      final answer = await runtime!.fetch(request('environment')).response;
      final body =
          jsonDecode(await utf8.decoder.bind(answer.body).join()) as Map;
      expect(body['state'], '${directory.path}/workbuddy-state.json');
    },
  );

  test(
    'slow consumer drains beyond the native credit window without truncation',
    () async {
      runtime = await open();
      await importAccount('a');
      final answer = await runtime!.fetch(request('large')).response;
      var bytes = 0;
      await for (final chunk in answer.body) {
        expect(chunk.every((b) => b == 97), isTrue);
        bytes += chunk.length;
        await Future<void>.delayed(const Duration(milliseconds: 1));
      }
      expect(bytes, 2621440);
    },
  );

  test(
    'supplier rejection keeps status detail and semantic response headers',
    () async {
      runtime = await open();
      await importAccount('a');
      final answer = await runtime!.fetch(request('refused')).response;
      expect(answer.status, 429);
      expect(answer.headers['retry-after'], '7');
      expect(answer.headers['x-novadesk-sign-in'], 'kept');
      expect(
        await utf8.decoder.bind(answer.body).join(),
        '{"error":{"code":11128,"message":"vendor detail"}}',
      );
    },
  );

  test(
    'host exit fails pending fetch instead of reporting an empty success',
    () async {
      runtime = await open();
      await importAccount('a');
      final request = runtime!.fetch({
        'provider': 'fixture',
        'account': 'fixture#a',
        'npm': '@ai-sdk/openai-compatible',
        'model': 'fixture-model',
        'url': 'https://fixture.invalid/exit',
      });
      await expectLater(request.response, throwsA(isA<PluginRuntimeFailure>()));
    },
  );

  test('cancellation before response head completes locally and host remains usable', () async {
    runtime = await open();
    await importAccount('a');
    final waiting = runtime!.fetch(request('hang'));
    final cancelled = expectLater(
      waiting.response,
      throwsA(isA<PluginRuntimeFailure>()),
    );
    await waiting.cancel();
    await cancelled;
    final answer = await runtime!.fetch(request('echo')).response;
    expect(
      jsonDecode(await utf8.decoder.bind(answer.body).join())['access'],
      'fake-a',
    );
  });

  test(
    'shutdown drains a rotating grant and saves it before the host exits',
    () async {
      runtime = await open();
      await runtime!.call('import', {
        'provider': 'fixture',
        'key': 'fixture#a',
        'auth': {
          'type': 'oauth',
          'access': 'fake-old',
          'refresh': 'fake-once',
          'expires': 1,
          'accountId': 'a',
          'uid': 'a',
        },
      });
      final renewal = runtime!.call('keepSignedIn', {
        'provider': 'fixture',
        'account': 'fixture#a',
      });
      await runtime!.close();
      expect((await renewal as Map)['renewed'], isTrue);
      final saved = jsonDecode(
        await File('${directory.path}/plugin-auth.json').readAsString(),
      );
      expect(saved['fixture#a']['access'], 'fake-renewed');
      expect(saved['fixture#a']['refresh'], 'fake-next');
    },
  );

  test(
    'bounded shutdown leaves the credential lease with an unfinished renewal',
    () async {
      final vendor = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => vendor.close(force: true));
      runtime = await open(refreshURL: 'http://127.0.0.1:${vendor.port}/refresh');
      await runtime!.call('import', {
        'provider': 'fixture',
        'key': 'fixture#a',
        'auth': {
          'type': 'oauth',
          'access': 'fake-old',
          'refresh': 'fake-once',
          'expires': 1,
          'accountId': 'a',
          'uid': 'a',
        },
      });
      final renewal = runtime!.call('keepSignedIn', {
        'provider': 'fixture',
        'account': 'fixture#a',
      });
      // Hold the vendor response until the second host has checked the lease.
      // Process startup speed must not decide whether renewal is unfinished.
      final pendingRefresh = await vendor.first;
      try {
        expect(
          await runtime!.close(timeout: const Duration(milliseconds: 1)),
          isFalse,
        );
        PluginRuntime? other;
        try {
          await expectLater(
            () async => other = await open(),
            throwsA(isA<PluginRuntimeFailure>()),
          );
        } finally {
          await other?.close();
        }
      } finally {
        await pendingRefresh.response.close();
      }
      expect((await renewal as Map)['renewed'], isTrue);
      expect(await runtime!.close(), isTrue);
      final saved = jsonDecode(
        await File('${directory.path}/plugin-auth.json').readAsString(),
      );
      expect(saved['fixture#a']['access'], 'fake-renewed');
      expect(saved['fixture#a']['refresh'], 'fake-next');
      runtime = await open();
    },
  );
}
