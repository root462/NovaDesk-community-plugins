import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';

import '../lib/plugin_stream.dart';

void main() {
  var aborts = 0, releases = 0;
  PluginStream begin() {
    aborts = releases = 0;
    final fetch = PluginStream(
      credit: (_) {},
      abort: () => aborts++,
      release: () => releases++,
      idleTimeout: const Duration(milliseconds: 100),
    );
    fetch.receive({'event': 'head', 'status': 200, 'headers': {}});
    return fetch;
  }

  test('a silent success response aborts and frees its slot once', () async {
    final fetch = begin();
    final reply = await fetch.response;
    await expectLater(
      reply.body.drain<void>(),
      throwsA(
        isA<PluginRuntimeFailure>().having(
          (e) => e.code,
          'code',
          'response_timeout',
        ),
      ),
    );
    await fetch.cancel();
    expect((aborts, releases), (1, 1));
  }, timeout: const Timeout(Duration(seconds: 5)));

  test('downstream backpressure suspends the upstream idle deadline', () async {
    final fetch = begin();
    final reply = await fetch.response;
    final chunks = <int>[];
    fetch.receive({
      'event': 'chunk',
      'data': base64Encode([1]),
    });
    await for (final bytes in reply.body) {
      chunks.addAll(bytes);
      if (chunks.length == 1) {
        await Future<void>.delayed(const Duration(milliseconds: 200));
        fetch.receive({
          'event': 'chunk',
          'data': base64Encode([2]),
        });
        fetch.receive({'result': true});
      }
    }
    expect(chunks, [1, 2]);
    expect((aborts, releases), (0, 1));
  });
}
