import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';

import 'operation_log.dart';
import 'background_json.dart';
import 'official_model_directory.dart';
import 'personal_plan_schedule.dart';
import 'plugin_accounts.dart';
import 'account_document_store.dart';
import 'plugin_runtime.dart';
import 'plugin_model_catalog.dart';
import 'plugin_model_quota.dart';

export 'plugin_model_catalog.dart' show PluginModelGrant;

// Parse and validate the opaque payload before consulting live permissions.
// Spend limits and provider verification must also cover the actual request body.
typedef _Envelope = ({Map body, String? messageModel, bool malformed});
_Envelope _decodeEnvelope(Uint8List bytes, bool inspectModel) {
  final body = jsonDecode(utf8.decode(bytes));
  if (body is! Map || body['body'] is! String) {
    throw const FormatException('Invalid native request');
  }
  final payload = base64Decode(body['body']);
  String? model;
  if (inspectModel) {
    try {
      final message = jsonDecode(utf8.decode(payload));
      if (message is Map && message['model'] is String) model = message['model'];
    } on FormatException {
      return (body: body, messageModel: null, malformed: true);
    }
  }
  return (body: body, messageModel: model, malformed: false);
}

Future<_Envelope> _parseEnvelope(Uint8List bytes, bool inspectModel) async =>
    bytes.length < backgroundJsonSize
        ? _decodeEnvelope(bytes, inspectModel)
        : Isolate.run(() => _decodeEnvelope(bytes, inspectModel));

/// Local capability boundary. Request conversion, recovery and supplier
/// credentials belong to the two native NovaDesk hosts on either side.
class PluginModelService extends ChangeNotifier {
  PluginModelService({
    required this.accounts,
    required this.store,
    this.directory,
    this.port = 3426,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;
  final PluginAccounts accounts;
  static const _settingsVersion = 5;
  final AccountDocumentStore store;
  final ValueListenable<OfficialModelDirectory>? directory;
  final int port;
  final DateTime Function() _now;
  List<PluginModel> _catalog = const [];
  Timer? _quotaBoundary;
  Map<String, dynamic> _data = {};
  Future<void> _writes = Future.value();
  HttpServer? _server;
  final _active = <PluginFetch, ({PluginModelGrant grant, String model})>{};
  bool _closed = false;
  String? error;
  bool get enabled => _data['enabled'] == true;
  bool get catalogReady => accounts.catalogReady;
  bool get catalogFailed => accounts.error == 'catalog_unavailable';
  bool get running => _server != null;
  Uri? get endpoint => _server == null
      ? null
      : Uri(scheme: 'http', host: '127.0.0.1', port: _server!.port);
  Set<String> get legacyKeys => {
    for (final key in _data['legacyKeys'] as List? ?? const [])
      if (key is String && key.isNotEmpty) key,
  };
  Future<void> saveConnectionBackup(List<Map<String, dynamic>> rows) =>
      _edit((data) {
        final backups = data.putIfAbsent('retiredConnections', () => {}) as Map;
        for (final row in rows) backups.putIfAbsent(row['id'], () => row);
      });
  Map get _rows => _data['grants'] as Map? ?? {};
  Map get routingSettings =>
      Map.unmodifiable(jsonDecode(jsonEncode(_data['routing'] ?? {})) as Map);
  List<PluginModel> get catalog => _catalog;

  List<PluginModel> _catalogAt(DateTime now) => pluginModelCatalog(
    [
      for (final grant in grants)
        if (grant.account.catalogObserved) grant,
    ],
    _data['routing'] as Map? ?? const {},
    now,
    directory: directory?.value,
  );

  void _updateCatalog() {
    _quotaBoundary?.cancel();
    final now = _now();
    _catalog = _catalogAt(now);
    DateTime? next = personalPlanSchedule?.nextChangeAfter(now);
    for (final model in _catalog) {
      for (final binding in model.bindings) {
        final at = binding.quota.nextChangeAt;
        if (at != null && (next == null || at.isBefore(next))) next = at;
      }
    }
    if (next != null) _quotaBoundary = Timer(next.difference(_now()), _changed);
  }

  bool get routingConnected => _data['routingConnected'] == true;
  Future<void> markRoutingConnected() =>
      _edit((data) => data['routingConnected'] = true);
  Set<String> get managedGroups =>
      (_data['managedGroups'] as List? ?? const []).whereType<String>().toSet();
  Future<void> saveManagedGroups(Set<String> groups) async {
    if (setEquals(groups, managedGroups)) return;
    await _edit((data) => data['managedGroups'] = groups.toList());
  }

  List<PluginModelGrant> get grants => List.unmodifiable([
    for (final account in accounts.accounts)
      PluginModelGrant(
        account,
        _rows[account.key]?['token'] ?? '',
        _rows[account.key]?['enabled'] == true &&
            _rows[account.key]?['registrationId'] == account.registrationId,
      ),
  ]);

  Future<void> start() async {
    final saved = await store.read();
    _data = saved.data;
    final version = _data['version'];
    final upgradeService = version != _settingsVersion;
    final routing = _data['routing'];
    if (_data.isEmpty || const {1, 2, 3}.contains(version)) {
      final rows = <String, dynamic>{};
      for (final account in accounts.accounts) {
        final legacy = (_data['bindings'] as Map? ?? {}).values.where(
          (v) =>
              v['accountId'] == account.facts['sourceId'] &&
              v['providerId'] == _legacyProvider(account.facts['sourceScope']),
        );
        if (legacy.isEmpty) continue;
        final old = legacy.first;
        rows[account.key] = {
          'token': old['key'],
          'enabled': old['enabled'] == true,
          'registrationId': old['registrationId'],
        };
      }
      _data = {
        'version': _settingsVersion,
        'enabled': _data['enabled'] == true,
        'grants': rows,
        'legacyKeys': [
          if (_data['poolKey'] is String) _data['poolKey'],
          for (final row in (_data['bindings'] as Map? ?? {}).values)
            if (row['key'] is String) row['key'],
        ],
      };
    } else if (version == 4) {
      for (final grant in _rows.values.whereType<Map>()) {
        grant.remove('selectedModels');
      }
      _data['version'] = _settingsVersion;
    } else if (upgradeService) {
      throw StateError('Unsupported model settings');
    }
    final upgradeRouting =
        routing is Map && routing['version'] != modelRoutingVersion;
    if (routing is Map && (upgradeService || upgradeRouting)) {
      _data['routing'] = upgradeModelRouting(routing);
    }
    if (upgradeService || upgradeRouting)
      await store.write(saved.revision, _data);
    _updateCatalog();
    accounts.addListener(_changed);
    directory?.addListener(_changed);
    if (enabled) {
      try {
        await _listen();
      } on SocketException {
        error = 'listener_unavailable';
      }
    }
  }

  static String? _legacyProvider(Object? scope) => switch (scope) {
    'MiniMax-cn' => 'minimax-cn',
    'MiniMax-global' => 'minimax-global',
    'WorkBuddy' => 'workbuddy-cn',
    'ZCode' => 'zcode-bigmodel',
    'RewardChannels' => 'loomy',
    _ => null,
  };
  static String _token() =>
      base64UrlEncode(List.generate(32, (_) => Random.secure().nextInt(256)))
          .replaceAll('=', '');

  Future<void> _edit(void Function(Map<String, dynamic>) change) {
    final next = _writes.then((_) async {
      if (_closed) throw StateError('Model service closed');
      final doc = await store.read();
      change(doc.data);
      try {
        await store.write(doc.revision, doc.data);
      } catch (_) {
        try {
          _data = (await store.read()).data;
        } catch (_) {
          _data = {'version': _settingsVersion, 'enabled': false, 'grants': {}};
          error = 'settings_unavailable';
        }
        _changed();
        rethrow;
      }
      _data = doc.data;
      _changed();
    });
    _writes = next.catchError((_) {});
    return next;
  }

  Future<void> enable(String key, bool value) async {
    final account = accounts.accounts.singleWhere((a) => a.key == key);
    await enableRegistrations({account.registration}, value);
  }

  /// Save a single consent for exactly the registrations the user saw.
  Future<void> enableRegistrations(
    Set<AccountRegistration> selection,
    bool value,
  ) {
    final expected = Set.of(selection);
    if (expected.isEmpty) return Future.value();
    return _edit((data) {
      final current = {for (final a in accounts.accounts) a.registration: a};
      final rows = data['grants'] as Map;
      for (final ref in expected) {
        final account = current[ref];
        if (account == null ||
            value &&
                (!account.active ||
                    account.error == 'authorization_required')) {
          throw StateError('Account registration changed');
        }
        final old = rows[ref.key] as Map?;
        rows[ref.key] = {
          'token': old?['registrationId'] == ref.id ? old!['token'] : _token(),
          'enabled': value,
          'registrationId': ref.id,
        };
      }
    });
  }

  Future<void> setAutoRoutingPriority(AutoRoutingPriority priority) =>
      _edit((data) => priority.saveTo(_routingForEdit(data)));

  Future<void> setModelPublished(String id, bool value) => _edit((data) {
    _catalogAt(_now()).singleWhere((model) => model.id == id && model.official);
    final routing = _routingForEdit(data);
    (routing.putIfAbsent('published', () => {}) as Map)[id] = value;
  });

  Map<String, dynamic> _routingForEdit(Map<String, dynamic> data) {
    final routing = upgradeModelRouting(data['routing'] as Map? ?? {});
    data['routing'] = routing;
    return routing;
  }

  Future<void> setAppModel(String provider, String id, bool value) =>
      _edit((data) {
        final model = _catalogAt(_now())
            .singleWhere((m) => m.id == id && m.official);
        if (!model.sourceProviders.contains(provider)) {
          throw StateError('Model is not supplied by this application');
        }
        final policy = _appPolicy(data, provider);
        (policy.putIfAbsent('models', () => {}) as Map)[id] = value;
      });

  Future<void> setAppGiftOnly(bool value) =>
      _edit((data) {
        final policy = _appPolicy(data, 'zcode');
        policy.remove('personalPlan');
        policy['giftOnly'] = value;
      });

  PersonalPlanSchedule? get personalPlanSchedule =>
      PersonalPlanSchedule.fromRouting(_data['routing'] as Map? ?? const {});
  bool get personalPlanOpen => personalPlanSchedule?.allows(_now()) ?? true;

  Future<void> setPersonalPlanSchedule(PersonalPlanSchedule schedule) =>
      _edit((data) {
        final policy = _appPolicy(data, 'zcode');
        if (schedule.mode != PersonalPlanMode.closed) policy.remove('giftOnly');
        policy['personalPlan'] = schedule.toJson();
      });

  Map _appPolicy(Map<String, dynamic> data, String provider) {
    final apps =
        _routingForEdit(data).putIfAbsent('applications', () => {}) as Map;
    return apps.putIfAbsent(provider, () => {}) as Map;
  }

  // NovaDesk owns display order. Keep its last observed order for offline views
  // and as the initial order when restoring groups on a new installation.
  Future<void> rememberPublishedOrder(List<String> ids) async {
    if (ids.isEmpty) return;
    final cached = routingSettings['order'] as List? ?? const [];
    if (listEquals(cached.take(ids.length).toList(), ids)) return;
    await _edit((data) {
      final routing = _routingForEdit(data);
      routing['order'] = {
        ...ids,
        ...?(routing['order'] as List?)?.whereType<String>(),
      }.toList();
    });
  }

  Future<void> setEnabled(bool value) async {
    await _edit((data) => data['enabled'] = value);
    if (value) {
      await _listen();
    } else {
      await _stop();
    }
    notifyListeners();
  }

  Future<void> _listen() async {
    if (_server != null || _closed) return;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
    if (_closed || !enabled) {
      await server.close(force: true);
      return;
    }
    _server = server;
    error = null;
    _server!.autoCompress = false;
    _server!.idleTimeout = const Duration(seconds: 30);
    _server!.listen(
      (r) => unawaited(_handle(r)),
      onError: (_) {
        error = 'listener_unavailable';
        if (!_closed) notifyListeners();
      },
    );
  }

  bool _current(PluginModelGrant grant) =>
      !_closed &&
      enabled &&
      accounts.accounts.any(
        (a) =>
            a.key == grant.account.key &&
            a.active &&
            a.registrationId == grant.account.registrationId,
      ) &&
      _rows[grant.account.key]?['enabled'] == true &&
      _rows[grant.account.key]?['token'] == grant.token &&
      _rows[grant.account.key]?['registrationId'] ==
          grant.account.registrationId;
  void _changed() {
    if (_closed) return;
    _updateCatalog();
    for (final entry in _active.entries.toList()) {
      if (!_current(entry.value.grant) ||
          !_publishedBindings(entry.value.grant.account)
              .any((binding) => binding.nativeId == entry.value.model)) {
        unawaited(entry.key.cancel());
      }
    }
    if (!enabled) unawaited(_stop());
    notifyListeners();
  }

  static bool _same(String a, String b) {
    var difference = a.length ^ b.length;
    for (var i = 0; i < a.length; i++) {
      difference |= a.codeUnitAt(i) ^ (i < b.length ? b.codeUnitAt(i) : 0);
    }
    return difference == 0;
  }

  PluginModelGrant? _authorize(HttpRequest request) {
    final header = request.headers.value('authorization') ?? '';
    if (!header.startsWith('Bearer ') || header.length > 1024) return null;
    final token = header.substring(7);
    for (final grant in grants) {
      if (grant.token.isNotEmpty &&
          _same(grant.token, token) &&
          _current(grant))
        return grant;
    }
    return null;
  }

  Future<void> _json(HttpResponse response, int status, Object body) async {
    response.statusCode = status;
    response.headers.contentType = ContentType.json;
    response.write(jsonEncode(body));
    await response.close();
  }

  Future<void> _handle(HttpRequest request) async {
    final log = OperationLog.current;
    final operation = log?.begin('gateway', 'request');
    PluginFetch? fetch;
    var headed = false;
    var failed = false;
    try {
      if (request.headers.value('origin') != null) {
        await _json(request.response, 403, {
          'error': 'browser_origin_not_allowed',
        });
        return;
      }
      final grant = _authorize(request);
      if (grant == null) {
        await _json(request.response, 401, {'error': 'grant_unavailable'});
        return;
      }
      if (!catalogReady && (!grant.account.catalogObserved || catalogFailed)) {
        request.response.headers.set('retry-after', '3');
        await _json(request.response, HttpStatus.serviceUnavailable, {
          'error': catalogFailed ? 'catalog_unavailable' : 'catalog_pending',
        });
        return;
      }
      final account = grant.account;
      final limits = accounts.providers[account.provider] ?? {};
      if (request.method == 'GET' && request.uri.path == '/plugin/catalog') {
        final models = [
          for (final binding in _publishedBindings(account))
            if (binding.available)
              {...binding.native, 'bridgeId': binding.exportedId},
        ];
        final usage = modelRoutingUsage(
          account.provider,
          account.models,
          account.usage,
          DateTime.now(),
        );
        await _json(request.response, 200, {
          'account': {
            'id': account.key,
            'provider': account.provider,
            'label': account.nickname,
          },
          'models': models,
          'usage': usage,
          'exportedUsage': _exportedUsage(account.provider, models, usage),
          'maxConcurrency': limits['maxConcurrency'] ?? 0,
          'maxAccounts': limits['maxAccounts'] ?? 0,
        });
        return;
      }
      if (request.method != 'POST' || request.uri.path != '/plugin/fetch') {
        await _json(request.response, 410, {
          'error': 'native_plugin_required',
          'message': 'Connect the LoongPass native NovaDesk plugin.',
        });
        return;
      }
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in request.timeout(const Duration(seconds: 30))) {
        if (bytes.length + chunk.length > 32 << 20)
          throw const FormatException('Request too large');
        bytes.add(chunk);
      }
      final verified = (directory?.value ?? OfficialModelDirectory.bundled)
          .requiresVerification(account.provider);
      final envelope = await _parseEnvelope(
        bytes.takeBytes(),
        verified || account.provider == 'zcode',
      );
      final body = envelope.body;
      // Native NovaDesk sends api.id; other clients may retain the catalog ID.
      // Several bindings can share a wire ID on the same account and SDK.
      bool matches(PluginModelBinding binding) =>
          binding.account.key == account.key &&
          (binding.native['apiId'] == body['model'] ||
              '${account.provider}/${binding.nativeId}' == body['model'] ||
              binding.exportedId == body['model']) &&
          binding.native['npm'] == body['npm'] &&
          _allowedURL(binding.native['url'], body['url']);
      if (!catalog.expand((m) => m.bindings).any(matches) ||
          body['method'] != 'POST' ||
          body['headers'] is! Map ||
          body['session'] is! String ||
          (body['session'] as String).length > 1024) {
        throw const FormatException('Invalid native request');
      }
      final headers = <String, String>{};
      for (final entry in (body['headers'] as Map).entries) {
        if (entry.key is! String || entry.value is! String)
          throw const FormatException('Invalid headers');
        final name = (entry.key as String).toLowerCase();
        if (!{
              'authorization',
              'x-api-key',
              'x-goog-api-key',
              'host',
              'connection',
              'content-length',
              'transfer-encoding',
            }.contains(name) &&
            !name.startsWith('x-loongpass-'))
          headers[name] = entry.value;
      }
      if (!_current(grant)) {
        await _json(request.response, 401, {'error': 'grant_unavailable'});
        return;
      }
      PluginModelBinding? admit(DateTime now) => _catalogAt(now)
          .where((m) => m.published)
          .expand((m) => m.bindings)
          .where((b) => b.available && matches(b))
          .firstOrNull;
      // Stale gateway routes for spent accounts must not occupy a native RPC.
      final snapshot = _catalog;
      var binding = admit(_now());
      if (binding != null) {
        try {
          await accounts.verifyCredential(account.key);
        } on PluginRuntimeFailure {
          rethrow;
        } catch (_) {
          await _json(request.response, 401, {'error': 'grant_unavailable'});
          return;
        }
        if (!_current(grant)) {
          await _json(request.response, 401, {'error': 'grant_unavailable'});
          return;
        }
        // Settings, registration, or an expiry can change during verification.
        final now = _now(), boundary = binding.quota.nextChangeAt;
        if ((account.usesZcodePlanKey && personalPlanSchedule != null) ||
            !identical(snapshot, _catalog) ||
            boundary != null && !boundary.isAfter(now)) {
          binding = admit(now);
        }
      }
      if (binding == null) {
        final hours = account.usesZcodePlanKey ? personalPlanSchedule : null;
        final now = _now();
        if (hours != null && !hours.allows(now)) {
          final opens = hours.nextChangeAfter(now);
          if (opens != null) {
            final seconds = (opens.difference(now).inMicroseconds /
                Duration.microsecondsPerSecond).ceil();
            request.response.headers.set('retry-after', seconds.toString());
          }
          await _json(request.response, opens == null ? 403 : 429, {
            'error': 'personal_plan_closed',
          });
          return;
        }
        request.response.headers.set('retry-after', '30');
        await _json(request.response, 429, {
          'error': 'model_quota_unavailable',
        });
        return;
      }
      // NovaDesk may qualify SystemOne's model by its provider and account.
      // Chat requests must carry the exact wire ID, even for shared aliases.
      if (verified) {
        final requested = envelope.messageModel;
        final id = binding.decides ? requested?.split('/').last : requested;
        if (id == null || id != binding.native['apiId']) {
          await _json(request.response, 403, {'error': 'model_mismatch'});
          return;
        }
      }
      // The native ZCode plugin chooses the debit path from the Messages
      // body. A cached bridge marker alone cannot enforce a spending choice.
      if (binding.onlyGiftFunds) {
        if (envelope.malformed) throw const FormatException('Invalid message');
        final url = Uri.parse(body['url'] as String);
        if (envelope.messageModel == null ||
            envelope.messageModel != binding.native['apiId'] ||
            !url.path.endsWith('/v1/messages')) {
          await _json(request.response, 403, {
            'error': 'gift_only_model_required',
          });
          return;
        }
      }
      final concurrency = limits['maxConcurrency'] as int? ?? 0;
      final atOnce = limits['maxAccounts'] as int? ?? 0;
      final busy = _active.values
          .where((g) => g.grant.account.key == account.key)
          .length;
      final activeAccounts = {
        for (final g in _active.values)
          if (g.grant.account.provider == account.provider) g.grant.account.key,
      };
      if ((concurrency > 0 && busy >= concurrency) ||
          (atOnce > 0 &&
              !activeAccounts.contains(account.key) &&
              activeAccounts.length >= atOnce) ||
          _active.length >= 128) {
        request.response.headers.set('retry-after', '1');
        await _json(request.response, 429, {'error': 'account_busy'});
        return;
      }
      final model = binding.native;
      final now = _now();
      final hours = account.provider == 'zcode' ? personalPlanSchedule : null;
      final deadline = hours?.spendingDeadline(now);
      fetch = accounts.runtime.fetch({
        'provider': account.provider,
        'account': account.key,
        'model': model['apiId'],
        'npm': model['npm'],
        'url': body['url'],
        'method': 'POST',
        'headers': headers,
        'body': body['body'],
        'session': body['session'],
        if (deadline != null) 'personalPlanDeadline': deadline,
      });
      _active[fetch] = (grant: grant, model: model['id'] as String);
      final pending = fetch;
      unawaited(
        request.response.done.then(
          (_) => pending.cancel(),
          onError: (_) => pending.cancel(),
        ),
      );
      final reply = await fetch.response;
      request.response.statusCode = reply.status;
      reply.headers.forEach(request.response.headers.set);
      headed = true;
      await request.response.addStream(reply.body);
      await request.response.close();
    } on FormatException {
      failed = true;
      if (!headed)
        await _json(request.response, 400, {'error': 'invalid_native_request'});
    } catch (error) {
      failed = true;
      if (!headed) {
        try {
          final (status, code) = switch (error) {
            PluginRuntimeFailure(code: 'host_busy') => (429, 'host_busy'),
            PluginRuntimeFailure(code: 'response_timeout') => (504, 'response_timeout'),
            PluginRuntimeFailure(code: 'host_closed' || 'host_lost' || 'request_not_sent') =>
              (503, 'native_runtime_unavailable'),
            _ => (502, 'native_runtime_unavailable'),
          };
          if (status == 429 || status == 503) {
            request.response.headers.set('retry-after', '3');
          }
          await _json(request.response, status, {'error': code});
        } catch (_) {}
      } else {
        try {
          await request.response.close();
        } catch (_) {}
      }
    } finally {
      if (operation != null) {
        log!.finish(
          'gateway',
          'request',
          operation,
          ok: !failed && request.response.statusCode < 400,
        );
      }
      if (fetch != null) {
        _active.remove(fetch);
        await fetch.cancel();
      }
    }
  }

  Iterable<PluginModelBinding> _publishedBindings(PluginAccount account) sync* {
    for (final model in catalog.where((m) => m.published)) {
      for (final binding in model.bindings) {
        if (binding.account.key == account.key && binding.enabled) yield binding;
      }
    }
  }

  // Resolve native window matching before adding account namespaces. The
  // bridge consumes this projection without duplicating the quota contract.
  static Map<String, dynamic>? _exportedUsage(
    String provider,
    List<Map<String, dynamic>> models,
    Map<String, dynamic>? usage,
  ) {
    if (usage == null) return null;
    final windows = <Map<String, dynamic>>[];
    for (final raw in usage['windows'] as List? ?? const []) {
      if (raw is! Map) continue;
      final ids = models
          .where((m) => modelWindowApplies(raw, m['id']))
          .map((m) => m['bridgeId'] ?? '$provider/${m['id']}')
          .toList();
      if (ids.isEmpty) continue;
      windows.add(
        {...raw, 'models': ids}
          ..remove('model')
          ..remove('notModels'),
      );
    }
    return {...usage, 'windows': windows};
  }

  static bool _allowedURL(Object? baseValue, Object? targetValue) {
    if (baseValue is! String || targetValue is! String) return false;
    final base = Uri.tryParse(baseValue), target = Uri.tryParse(targetValue);
    if (base == null ||
        target == null ||
        !{'https', 'http'}.contains(base.scheme) ||
        target.userInfo.isNotEmpty ||
        target.fragment.isNotEmpty ||
        target.scheme != base.scheme ||
        target.host != base.host ||
        target.port != base.port)
      return false;
    if (target.pathSegments.any(
      (s) => s == '..' || s == '.' || s.contains('/'),
    ))
      return false;
    final prefix = base.path.replaceAll(RegExp(r'/+$'), '');
    return target.path == prefix || target.path.startsWith('$prefix/');
  }

  Future<void> _stop() async {
    final server = _server;
    _server = null;
    for (final fetch in _active.keys.toList()) {
      await fetch.cancel();
    }
    await server?.close(force: true);
  }

  Future<void> close() async {
    _closed = true;
    _quotaBoundary?.cancel();
    _catalog = const [];
    accounts.removeListener(_changed);
    directory?.removeListener(_changed);
    await _stop();
    await _writes;
    super.dispose();
  }
}

extension ApplicationModelPolicy on PluginModelService {
  bool allowsModel(String provider, String id) =>
      appModelAllowed(routingSettings, provider, id);
  bool giftOnlyForApp(String provider) =>
      provider == 'zcode' && personalPlanSchedule?.mode == PersonalPlanMode.closed;
}
