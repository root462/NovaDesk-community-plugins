import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../lib/staged_inkstone_key.dart';
import 'temp_directory.dart';

void main() {
  test(
    'the private handoff preserves refused, replaced or unsafe input',
    () async {
      final dir = await createTestTempDir('handoff-');
      final file = File('${dir.path}/inkstone.key');
      Future<void> mode(String path, String mode) async {
        expect((await Process.run('chmod', [mode, path])).exitCode, 0);
      }

      var calls = 0;
      Future<bool> save(String key) async {
        expect(key, 'sk-example');
        calls++;
        return true;
      }

      await mode(dir.path, '700');
      await consumePrivateKey(file, save);
      await file.writeAsString('sk-example\n');
      await mode(file.path, '644');
      await consumePrivateKey(file, save);
      await mode(file.path, '600');
      final link = Link('${dir.path}/link');
      await link.create(file.path);
      await consumePrivateKey(File(link.path), save);
      expect(calls, 0);
      await consumePrivateKey(file, (_) async => false);
      expect(await file.exists(), isTrue);
      await consumePrivateKey(file, (_) async {
        await file.writeAsString('sk-replacement');
        return true;
      });
      expect(await file.readAsString(), 'sk-replacement');
      await file.writeAsString('sk-example\n');
      await consumePrivateKey(file, save);
      expect(calls, 1);
      expect(await file.exists(), isFalse);
    },
    skip: Platform.isWindows,
  );
}
