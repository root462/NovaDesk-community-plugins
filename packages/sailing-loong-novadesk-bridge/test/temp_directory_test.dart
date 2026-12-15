import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'temp_directory.dart';

void main() {
  test('createTestTempDir removes populated directories after later teardowns', () async {
    late Directory created;
    final events = <String>[];
    addTearDown(() {
      events.add('outer');
      expect(created.existsSync(), isFalse);
      expect(events, ['resource', 'outer']);
    });
    created = await createTestTempDir('loongpass-temp-helper-');
    addTearDown(() {
      expect(created.existsSync(), isTrue);
      events.add('resource');
    });
    await File('${created.path}/marker.txt').writeAsString('occupied');
    expect(await created.exists(), isTrue);
  });

  test('createTestTempDirSync ignores a directory already removed by the test', () {
    late Directory created;
    addTearDown(() {
      expect(created.existsSync(), isFalse);
    });
    created = createTestTempDirSync('loongpass-temp-helper-sync-');
    expect(created.existsSync(), isTrue);
    created.deleteSync(recursive: true);
  });
}
