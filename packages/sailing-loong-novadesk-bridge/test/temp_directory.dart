import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Creates a temporary directory and schedules its recursive removal on
/// teardown immediately, so setup or startup failures never leave it behind.
Future<Directory> createTestTempDir(String prefix) async {
  final directory = await Directory.systemTemp.createTemp(prefix);
  addTearDown(() async {
    if (await directory.exists()) {
      await directory.delete(recursive: true);
    }
  });
  return directory;
}

/// Synchronous companion to [createTestTempDir].
Directory createTestTempDirSync(String prefix) {
  final directory = Directory.systemTemp.createTempSync(prefix);
  addTearDown(() {
    if (directory.existsSync()) {
      directory.deleteSync(recursive: true);
    }
  });
  return directory;
}
