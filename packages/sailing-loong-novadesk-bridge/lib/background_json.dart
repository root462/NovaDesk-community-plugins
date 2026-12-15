import 'dart:convert';
import 'dart:isolate';
import 'dart:typed_data';

// Small messages are common on the streaming path. Copying them to another
// isolate would cost more than decoding them in place.
const backgroundJsonSize = 64 * 1024;

Future<Object?> decodeJsonText(String text) async =>
    text.length < backgroundJsonSize
    ? jsonDecode(text)
    : Isolate.run(() => jsonDecode(text));

Future<Object?> decodeJsonBytes(Uint8List bytes) async =>
    bytes.length < backgroundJsonSize
    ? jsonDecode(utf8.decode(bytes))
    : Isolate.run(() => jsonDecode(utf8.decode(bytes)));

Future<String> encodeDocument(Map<String, dynamic> document) =>
    Isolate.run(() => jsonEncode(document));

Uint8List encodeJsonLine(Map<String, Object?> message) =>
    utf8.encode('${jsonEncode(message)}\n');

Future<Uint8List> encodeLargeJsonLine(Map<String, Object?> message) =>
    Isolate.run(() => encodeJsonLine(message));
