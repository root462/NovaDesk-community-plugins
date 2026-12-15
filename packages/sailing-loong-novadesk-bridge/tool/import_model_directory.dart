import 'dart:convert';
import 'dart:io';

import '../lib/model_directory_seed.g.dart';
import '../lib/official_model_directory.dart';

// Deliberate release-maintenance action. Builds always use the checked-in seed.
Future<void> main(List<String> args) async {
  final check = args.length == 2 && args.last == '--check';
  if (args.length != 1 && !check) {
    stderr.writeln(
      'Usage: dart run tool/import_model_directory.dart <models.json> [--check]',
    );
    exitCode = 64;
    return;
  }
  final bytes = await File(args.first).readAsBytes();
  final next = await verifyModelDirectory(
    bytes,
    await File('${args.first}.sig').readAsString(),
  );
  final json = utf8.decode(bytes);
  final previous = OfficialModelDirectory.bundled;
  if (next.revision < previous.revision ||
      (next.revision == previous.revision &&
          json != bundledModelDirectoryJson)) {
    throw const FormatException(
      'The offline snapshot cannot roll back or change an existing revision',
    );
  }
  if (json.contains("'''"))
    throw const FormatException('Invalid Dart raw string delimiter');
  final generated =
      "// Generated from the signed website directory by tool/import_model_directory.dart.\n"
      "const bundledModelDirectoryJson = r'''$json''';\n";
  final file = File.fromUri(
    Platform.script.resolve('../lib/model_directory_seed.g.dart'),
  );
  if (check) {
    if (await file.readAsString() != generated)
      throw StateError('Offline model directory differs from signed source');
  } else {
    await file.writeAsString(generated);
  }
  stdout.writeln('Verified model directory revision ${next.revision}.');
}
