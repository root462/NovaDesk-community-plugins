import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';

import 'model_directory_seed.g.dart';
import 'official_model_directory.dart';

/// Owns the signed directory, its offline cache, and refresh schedule. Model
/// views, account reads and inference only consume the current snapshot.
class ModelDirectoryUpdates extends ValueNotifier<OfficialModelDirectory> {
  ModelDirectoryUpdates(
    this.cache, {
    Uri? endpoint,
    this.publicKey = modelDirectoryPublicKey,
  }) : endpoint = endpoint ?? modelDirectoryEndpoint,
       super(OfficialModelDirectory.bundled);

  final File cache;
  final Uri endpoint;
  final String publicKey;
  static const _limit = 1024 * 1024;
  static const _timeout = Duration(seconds: 10);
  static final _entityTag = RegExp(r'^(?:W/)?"[!\x23-\x7e]*"$');
  static String? _validator(Object? value) =>
      value is String && value.length <= 256 && _entityTag.hasMatch(value)
      ? value
      : null;
  final _client = HttpClient()..connectionTimeout = _timeout;
  String _digest = sha256
      .convert(utf8.encode(bundledModelDirectoryJson))
      .toString();
  String? _etag;
  Timer? _timer;
  Future<bool>? _pending;
  bool _closed = false;

  Future<void> start() async {
    try {
      if (await cache.length() <= 2 * _limit) {
        final saved = jsonDecode(await cache.readAsString()) as Map;
        final bytes = base64.decode(saved['document'] as String);
        final directory = await verifyModelDirectory(
          bytes,
          saved['signature'] as String,
          publicKey: publicKey,
        );
        final digest = sha256.convert(bytes).toString();
        if (!_closed && _accepts(directory, digest)) {
          _digest = digest;
          _etag = _validator(saved['etag']);
          value = directory;
        }
      }
    } on Object {
      // The app ships a complete offline snapshot for a missing or damaged cache.
    }
    if (_closed) return;
    _timer ??= Timer.periodic(
      const Duration(hours: 6),
      (_) => unawaited(refresh()),
    );
    unawaited(refresh());
  }

  bool _accepts(OfficialModelDirectory next, String digest) =>
      next.preservesRestrictionsOf(value) &&
      (next.revision > value.revision ||
          (next.revision == value.revision && digest == _digest));

  Future<bool> refresh() {
    if (_closed) return Future.value(false);
    return _pending ??= _refresh().whenComplete(() => _pending = null);
  }

  Future<({int status, String? etag, Uint8List bytes})> _get(
    Uri uri,
    int limit, {
    String? etag,
  }) async {
    final request = await _client.getUrl(uri).timeout(_timeout);
    request.followRedirects = false;
    if (etag != null) request.headers.set(HttpHeaders.ifNoneMatchHeader, etag);
    final response = await request.close().timeout(
      _timeout,
      onTimeout: () {
        request.abort();
        throw TimeoutException('Model directory response timed out');
      },
    );
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response.timeout(_timeout)) {
      if (bytes.length + chunk.length > limit)
        throw const FormatException('Oversized model directory response');
      bytes.add(chunk);
    }
    return (
      status: response.statusCode,
      etag: _validator(response.headers.value(HttpHeaders.etagHeader)),
      bytes: bytes.takeBytes(),
    );
  }

  Future<bool> _refresh() async {
    try {
      final latest = await _get(endpoint, _limit, etag: _etag);
      if (latest.status == HttpStatus.notModified) return _etag != null;
      if (latest.status != HttpStatus.ok || _closed) return false;
      final signature = await _get(
        endpoint.replace(path: endpoint.path + '.sig'),
        256,
      );
      if (signature.status != HttpStatus.ok || _closed) return false;
      final text = ascii.decode(signature.bytes).trim();
      final next = await verifyModelDirectory(
        latest.bytes,
        text,
        publicKey: publicKey,
      );
      final digest = sha256.convert(latest.bytes).toString();
      if (!_accepts(next, digest) || _closed) return false;
      final saved = jsonEncode({
        'document': base64.encode(latest.bytes),
        'signature': text,
        'etag': latest.etag,
      });
      final temporary = File(cache.path + '.tmp');
      await temporary.writeAsString(saved, flush: true);
      await temporary.rename(cache.path);
      if (_closed) return false;
      _etag = latest.etag;
      if (digest != _digest) {
        _digest = digest;
        value = next;
      }
      return true;
    } on Object {
      return false;
    }
  }

  @override
  void dispose() {
    _closed = true;
    _timer?.cancel();
    _client.close(force: true);
    super.dispose();
  }
}
