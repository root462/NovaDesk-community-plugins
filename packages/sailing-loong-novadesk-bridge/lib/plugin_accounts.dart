import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import 'plugin_runtime.dart';
import 'plugin_account_tasks.dart';
import 'plugin_credentials.dart';
import 'account_document_store.dart';
import 'account_contacts.dart';
import 'account_registration.dart';
import 'plugin_credit_balance.dart';
import 'zcode_api.dart';
import 'zcode_rewards.dart';
import 'credit_expiry_history.dart';

part 'plugin_account_contacts.dart';

/// ZCode activity eligibility belongs to the official regional account, even
/// when the native host exposes separate personal and team profiles.
String zcodeRewardIdentity(String realm, String uid) =>
    jsonEncode([realm, uid]);

typedef ZcodeDeviceBinding = ({String owner, String device});

bool zcodeDeviceConflict(
  ZcodeDeviceBinding target,
  Iterable<ZcodeDeviceBinding> others,
) => others.any(
  (other) => target.owner == other.owner
      ? target.device != other.device
      : target.device == other.device,
);

/// Daily reward facts belong to the official identity, not a native slot.
String pluginRewardIdentity(String provider, String realm, String uid) =>
    jsonEncode([provider, realm, uid]);

typedef AccountRegistration = ({String key, String id});

typedef AccountPlan = ({String provider, String realm, String? name});

class PluginAccount {
  PluginAccount({
    required this.key,
    required this.facts,
    required this.active,
    required this.models,
    this.catalogObserved = true,
    this.planRestrictedModels = const [],
    this.usage,
    this.queriedAt,
    ZcodeGiftExpiry? nativeGift,
    this.error,
    this.source,
    this.usesApiKey = false,
    this.zcodeDevice,
  }) : _nativeGift =
           nativeGift ??
           (facts['provider'] == 'zcode'
               ? ZcodeGiftExpiry.fromUsage(usage, queriedAt)
               : null);
  final ZcodeGiftExpiry? _nativeGift;
  final String key;
  final Map<String, dynamic> facts;
  final List<Map<String, dynamic>> models;

  /// Models the app explicitly listed outside this account's current plan.
  final List<Map<String, dynamic>> planRestrictedModels;
  final bool catalogObserved;
  final Map<String, dynamic>? usage;

  /// Time of the last successful official usage read, never a failed attempt.
  final DateTime? queriedAt;
  final String? error;
  final String? source;
  final bool usesApiKey;
  bool get usesZcodePlanKey => provider == 'zcode' && usesApiKey;
  final bool active;
  String get provider => facts['provider'];
  String get uid => facts['uid'] ?? '';
  String get nickname => AccountContacts.redactLabel(facts['label'] ?? uid);
  AccountContacts get contacts =>
      AccountContacts.read(facts['contacts'] as Map?);
  AccountContacts get manualContacts =>
      AccountContacts.read(facts['manualContacts'] as Map?);
  String get label => AccountContacts.displayLabel(facts);
  String get realm => facts['realm'] ?? '';
  String get registrationId => facts['registrationId'];
  AccountRegistration get registration => (key: key, id: registrationId);
  AccountPlan get plan {
    final reported = usage?['plan'];
    final names = provider == 'zcode'
        ? zcodePlans(_reward)
              .where((p) => p['status'] == 'active')
              .map((p) => p['name'])
              .whereType<String>()
              .where((name) => name.trim().isNotEmpty)
              .toSet()
              .join(' · ')
        : '';
    return (
      provider: provider,
      realm: realm,
      name: reported is String && reported.trim().isNotEmpty
          ? reported.trim()
          : names.isEmpty
          ? null
          : names,
    );
  }

  AccountPlan planForWindow(Map window) {
    final name = window['plan'];
    return name is String && name.trim().isNotEmpty
        ? (provider: provider, realm: realm, name: name.trim())
        : plan;
  }

  Set<AccountPlan> get plans {
    final windows = (usage?['windows'] as List? ?? const []).whereType<Map>();
    final observed = {for (final w in windows) planForWindow(w)};
    if (observed.isEmpty || plan.name != null) observed.add(plan);
    return observed;
  }

  final String? zcodeDevice;
  ZcodeDeviceBinding? get zcodeBinding =>
      active && provider == 'zcode' && uid.isNotEmpty && zcodeDevice != null
      ? (
          owner: zcodeRewardIdentity(realm, uid),
          device: zcodeDevice!.toLowerCase(),
        )
      : null;
  bool get zcodeGiftOnly =>
      provider == 'zcode' && facts['zcodeGiftOnly'] == true;

  PluginCreditBalance? get creditBalance {
    if (provider != 'zcode') return pluginCreditBalance(provider, usage);
    final now = DateTime.now();
    if (usesZcodeRewardExpiry) {
      final bucket = zcodeBuckets(_reward)
          .where((b) => zcodeTime(b.expiresAt)?.isAfter(now) != false)
          .singleOrNull;
      if (bucket?.remaining != null && bucket!.unit != '单位未知') {
        return PluginCreditBalance(bucket.remaining!, bucket.unit);
      }
      return null;
    }
    final windows = (usage?['windows'] as List? ?? const [])
        .whereType<Map>()
        .where(
          (w) =>
              w['runsOutAt'] != null ||
              w['limit'] is num ||
              w['balance'] is num ||
              w['amount'] is num,
        );
    if (windows.any((w) => w['runsOutAt'] != null)) {
      final window = windows.singleOrNull;
      if (window == null) return null;
      final deadline = DateTime.tryParse(window['runsOutAt'].toString());
      final left = zcodeUnits(window['balance'] ?? window['runsOut']);
      final unit = window['unit'];
      return deadline?.isAfter(now) == true && left != null && zcodeText(unit)
          ? PluginCreditBalance(left, unit as String)
          : null;
    }
    return zcodeGiftOnly ? null : pluginCreditBalance(provider, usage);
  }

  DateTime? get balanceObservedAt =>
      provider == 'zcode' && usesZcodeRewardExpiry
      ? ZcodeGiftExpiry.rewardObservedAt(_reward) ?? queriedAt
      : queriedAt;

  Map get _reward => facts['reward'] is Map ? facts['reward'] : const {};
  bool get usesZcodeRewardExpiry => _nativeGift?.usesReward(_reward) ?? false;
  DateTime? get creditExpiryObservedAt => usesZcodeRewardExpiry
      ? ZcodeGiftExpiry.rewardObservedAt(_reward)
      : provider == 'zcode'
      ? _nativeGift?.observedAt
      : queriedAt;
  List<PluginCreditExpiry> get creditExpiryBatches =>
      creditExpiriesAt(DateTime.now());
  List<PluginCreditExpiry> creditExpiriesAt(DateTime now) =>
      pluginCreditExpiryBatches(
        usage,
        _reward,
        now,
        provider: provider,
        queriedAt: queriedAt,
        nativeGift: _nativeGift,
      );
  PluginCreditExpiry? get creditExpiry =>
      nextPluginCreditExpiry(creditExpiryBatches);
}

typedef _GiftOwner = ({
  String? registration,
  String uid,
  String realm,
  String? accountId,
});
_GiftOwner _giftOwner(Map row) => (
  registration: row['registrationId'],
  uid: row['uid'],
  realm: row['realm'],
  accountId: row['uid'] == '' ? row['accountId'] : null,
);

/// Data-layer owner of account projections and maintenance. The native host
/// alone writes or refreshes credentials. Getters only expose cached facts.
class PluginAccounts extends ChangeNotifier {
  PluginAccounts({
    required this.runtime,
    required String directory,
    required this.store,
    required this.enabledProviders,
    this.readLocalZcodeDevice,
  }) : credentials = PluginCredentials(runtime);
  final PluginRuntime runtime;
  final PluginCredentials credentials;
  final _tasks = PluginAccountTasks();
  final AccountDocumentStore store;
  final Set<String> enabledProviders;
  final Future<String?> Function()? readLocalZcodeDevice;
  String? _localZcodeDevice;
  String? get localZcodeDevice => _localZcodeDevice;

  Future<String?> observeLocalZcodeDevice() async {
    final device = await readLocalZcodeDevice?.call();
    if (!_closed && device != _localZcodeDevice) {
      _localZcodeDevice = device;
      notifyListeners();
    }
    return device;
  }

  Map<String, dynamic> _data = {};
  Map<String, Map<String, dynamic>> _native = {};
  Map<String, Map<String, dynamic>> _providers = {};
  final _catalogs =
      <
        String,
        ({
          List<Map<String, dynamic>> eligible,
          List<Map<String, dynamic>> restricted,
        })
      >{};
  final _usage = <String, Map<String, dynamic>>{};
  final _queried = <String, DateTime>{};
  final _gifts = <String, ({_GiftOwner owner, ZcodeGiftExpiry expiry})>{};
  final _errors = <String, String>{};
  Future<void> _writes = Future.value();
  Future<void>? _refreshing;
  StreamSubscription<Map<String, dynamic>>? _events;
  Timer? _renewal, _catalogTimer, _eventTimer;
  bool _closed = false, _maintaining = false;
  String? error;
  bool _catalogReady = false;

  /// A complete observation is required before publishing routing to NovaDesk.
  bool get catalogReady => _catalogReady;

  Map<String, dynamic>? _historySource;
  List<AccountExpiryRecord> _history = const [];
  List<AccountExpiryRecord> get expiryHistory {
    // Every durable edit swaps in a fresh document revision.
    if (identical(_historySource, _data)) return _history;
    final result = <AccountExpiryRecord>[];
    final seen = <String>{};
    for (final row
        in (_data['accounts'] as Map? ?? const {}).values.whereType<Map>()) {
      if (row['removed'] == true) continue;
      final owner = creditHistoryOwner(row);
      if (!seen.add(owner)) continue;
      final records = _data['expiryHistory']?[owner] as Map? ?? const {};
      final batches = records.values
          .map(CreditExpiryEvidence.read)
          .whereType<CreditExpiryEvidence>()
          .toList();
      final identified = <String, Set<String>>{};
      for (final b in batches) {
        if (b.sourceId.isNotEmpty) (identified[b.timestamp] ??= {}).add(b.unit);
      }
      final label = AccountContacts.displayLabel(row);
      for (final batch in batches) {
        final units = identified[batch.timestamp];
        if (batch.sourceId.isEmpty &&
            units != null &&
            (units.contains(batch.unit) ||
                batch.unit.isEmpty && units.length == 1))
          continue;
        result.add((
          provider: row['provider'] as String,
          account: label,
          batch: batch,
        ));
      }
    }
    _historySource = _data;
    return _history = List.unmodifiable(result);
  }

  Map<String, Map<String, dynamic>> get providers =>
      Map.unmodifiable(_providers);
  List<PluginAccount> get accounts => List.unmodifiable([
    for (final entry in (_data['accounts'] as Map? ?? {}).entries)
      if (entry.value['removed'] != true && _ownsSlot(entry.key))
        _snapshot(entry.key, entry.value),
  ]);

  PluginAccount _snapshot(String key, Map row) {
    final active = _active(key, row);
    final auth = _native[key];
    final catalog = active ? _catalogs[key] : null;
    final zcode = row['provider'] == 'zcode';
    return PluginAccount(
      key: key,
      facts: _accountFacts(row),
      usesApiKey: auth?['type'] == 'api',
      active: active,
      catalogObserved: _catalogs.containsKey(key),
      models: catalog?.eligible ?? const [],
      planRestrictedModels: catalog?.restricted ?? const [],
      usage: active ? _usage[key] : null,
      queriedAt: active ? _queried[key] : null,
      nativeGift: zcode ? _giftFor(key, row) : null,
      error: _errors[key],
      zcodeDevice: zcode && active ? _savedZcodeDevice(auth) : null,
      source: active && auth?['source'] is String
          ? auth!['source'] as String
          : null,
    );
  }

  static String? _savedZcodeDevice(Map? auth) {
    if (auth?['type'] != 'oauth' || auth?['refresh'] is! String) return null;
    try {
      final state = jsonDecode(auth!['refresh'] as String);
      return state is Map ? zcodeDeviceId(state['device']) : null;
    } on FormatException {
      return null;
    } on ZcodeFailure {
      return null;
    }
  }

  /// Read the native owner's current file, including slots not yet imported
  /// into the UI. A conflict must stop a submission even after a captcha.
  Future<bool> hasZcodeBindingConflict(
    PluginAccount account,
    String device,
  ) async {
    final Map<String, Map<String, dynamic>> native;
    try {
      native = await credentials.all();
    } catch (_) {
      throw const ZcodeFailure('credential_unavailable');
    }
    if (!_sameIdentity(account.key, account.facts, native[account.key]) ||
        _savedZcodeDevice(native[account.key]) != device) {
      throw const ZcodeFailure('cancelled');
    }
    final target = (
      owner: zcodeRewardIdentity(account.realm, account.uid),
      device: device,
    );
    return zcodeDeviceConflict(target, [
      for (final entry in native.entries)
        if (entry.key.split('#').first == 'zcode')
          if (_identity(entry.key, entry.value) case final identity?)
            if (_savedZcodeDevice(entry.value) case final mid?)
              (
                owner: zcodeRewardIdentity(identity.realm, identity.uid),
                device: mid,
              ),
    ]);
  }

  Future<void> setZcodeGiftOnly(PluginAccount account, bool value) =>
      edit((data) {
        final row = data['accounts']?[account.key];
        if (row is! Map ||
            row['provider'] != 'zcode' ||
            row['removed'] == true ||
            row['quarantine'] != null ||
            row['registrationId'] != account.registrationId ||
            row['uid'] != account.uid ||
            row['realm'] != account.realm) {
          throw StateError('Account registration changed');
        }
        row['zcodeGiftOnly'] = value;
      });

  ZcodeGiftExpiry _giftFor(String key, Map row) {
    final gift = _gifts[key];
    return gift != null && _active(key, row) && gift.owner == _giftOwner(row)
        ? gift.expiry
        : ZcodeGiftExpiry.unobserved;
  }

  Map<String, dynamic> _accountFacts(Map row) {
    final facts = Map<String, dynamic>.from(row);
    if (row['provider'] == 'zcode' &&
        row['realm'] is String &&
        row['uid'] is String) {
      final reward =
          _data['zcode']?['rewards']?[zcodeRewardIdentity(
            row['realm'],
            row['uid'],
          )];
      if (reward is Map) {
        // This projection is detached from the sole durable journal. Consumer
        // snapshots cannot mutate the data owner through nested map values.
        facts['reward'] = jsonDecode(jsonEncode(reward));
      }
    }
    if (row['provider'] != 'zcode' &&
        row['provider'] is String &&
        row['realm'] is String &&
        row['uid'] is String) {
      final reward =
          _data['rewards']?[pluginRewardIdentity(
            row['provider'],
            row['realm'],
            row['uid'],
          )];
      if (reward is Map) facts['reward'] = jsonDecode(jsonEncode(reward));
    }
    return Map.unmodifiable(facts);
  }

  /// Restores verified local identities. Provider observations arrive separately.
  Future<void> start() async {
    _data = (await store.read()).data;
    final native = await _reconcile();
    _events = runtime.events.listen((event) {
      if (!{'auth', 'signIn', 'recovered'}.contains(event['event'])) return;
      _scheduleCredentialRefresh();
    });
    _renewal = Timer.periodic(
      const Duration(seconds: 30),
      (_) => unawaited(_maintain()),
    );
    _catalogTimer = Timer.periodic(
      const Duration(minutes: 15),
      (_) => unawaited(refresh().catchError((_) {})),
    );
    unawaited(_startRefresh(native).catchError((_) {}));
  }

  Future<void> refresh() => _startRefresh();

  Future<void> _startRefresh([Map<String, Map<String, dynamic>>? restored]) =>
      _refreshing ??= _refresh(restored).whenComplete(() => _refreshing = null);

  Future<Map<String, Map<String, dynamic>>> _reconcile() async {
    final native = await _readCredentials();
    for (final entry in (_data['accounts'] as Map? ?? {}).entries) {
      if (entry.value['removed'] == true &&
          _ownsSlot(entry.key) &&
          native.containsKey(entry.key)) {
        await runtime.call('signOut', {
          'provider': entry.key.split('#').first,
          'account': entry.key,
        });
        native.remove(entry.key);
      }
    }
    await _observe(native);
    return native;
  }

  Future<Map<String, Map<String, dynamic>>> _readCredentials() async {
    try {
      return await credentials.all();
    } catch (_) {
      _native = {};
      rethrow;
    }
  }

  Future<void> _refresh(Map<String, Map<String, dynamic>>? restored) async {
    if (_closed) return;
    if (error != null) {
      error = null;
      notifyListeners();
    }
    try {
      if (enabledProviders.contains('zcode')) await observeLocalZcodeDevice();
      final native = restored ?? await _reconcile();
      if (_closed) return;
      final registrations = {
        for (final key in native.keys) key: _row(key)?['registrationId'],
      };
      // Read capabilities and slots locally. Every vendor hook then goes
      // through the same per-account budget as usage and rewards.
      final rows = await runtime.call('providers', {
        'off': runtime.providerIds,
        'offAccounts': [
          for (final key in native.keys)
            if (!_active(key, _row(key))) key,
        ],
      }) as List;
      if (_closed) return;
      final firstListing = _providers.isEmpty;
      _providers = {
        for (final row in rows)
          if (enabledProviders.contains(row['id']))
            row['id']: Map<String, dynamic>.unmodifiable({
              ...Map<String, dynamic>.from(row),
              'accounts': [
                for (final a in row['accounts'] as List)
                  if (_active(a['key'], _row(a['key']))) a,
              ],
            }),
      };
      if (firstListing && _providers.isNotEmpty) notifyListeners();
      await Future.wait([
        for (final provider in _providers.values)
          for (final account in provider['accounts'] as List)
            _refreshSlot(account['key'], registrations[account['key']]),
      ]);
      if (_closed) return;
      // A catalog or usage hook can change the native credential store.
      await _observe(await _readCredentials());
      if (_closed) return;
      _catalogReady = true;
      error = null;
    } catch (_) {
      _catalogReady = false;
      error = 'catalog_unavailable';
      rethrow;
    } finally {
      if (!_closed) notifyListeners();
    }
  }

  Future<void> runAccountTask(
    String key,
    Future<void> Function() action, {
    bool userInitiated = false,
  }) {
    final limit = _providers[key.split('#').first]?['maxAccounts'] as int? ?? 0;
    return _tasks.run(key, limit, action, userInitiated: userInitiated);
  }

  Future<void> refreshRegistration(AccountRegistration registration) async {
    final key = registration.key;
    try {
      await _refreshSlot(key, registration.id);
      final row = _row(key);
      if (!_active(key, row) ||
          row!['registrationId'] != registration.id ||
          const {
            'account_unavailable',
            'authorization_required',
            'usage_unavailable',
          }.contains(_errors[key])) {
        throw StateError('Account balance unavailable');
      }
    } finally {
      if (!_closed) notifyListeners();
    }
  }

  Future<void> _refreshSlot(String key, Object? registration) => runAccountTask(
    key,
    () async {
      final row = _row(key);
      if (!_active(key, row) || row!['registrationId'] != registration) return;
      final expected = Map<String, dynamic>.from(row);
      try {
        await _live(key, expected);
      } catch (_) {
        return;
      }
      final rows = await runtime.call('providers', {'account': key}) as List;
      if (!_sameRegistration(key, registration)) return;
      final provider = rows.singleOrNull as Map?;
      final slots = provider?['accounts'] as List? ?? const [];
      final slot = slots.where((s) => s['key'] == key).firstOrNull as Map?;
      if (provider == null || slot == null) {
        _discard(key);
        return;
      }
      await _refreshAccount(key, expected, provider, slot);
      if (!_closed && !_catalogReady) notifyListeners();
    },
  );

  Future<void> _refreshAccount(
    String key,
    Map<String, dynamic> expected,
    Map provider,
    Map account,
  ) async {
    try {
      await _live(key, expected);
      if (provider['accountProfile'] == true &&
          _native[key]?['type'] == 'oauth') {
        await _readAccountProfile(key, expected);
      }
      List<Map<String, dynamic>>? models;
      var catalogFailed = account['fellBack'] == true;
      Map? loaded;
      try {
        loaded = await runtime.call('load', {
          'provider': provider['id'],
          'account': key,
        }) as Map;
      } catch (_) {
        catalogFailed = true;
      }
      await _live(key, expected);
      final own = account['models'] as List?;
      if (loaded != null &&
          (account['fellBack'] != true || !_catalogs.containsKey(key))) {
        models = List.unmodifiable([
          for (final model in provider['models'] as List)
            if (own == null || own.contains(model['id']))
              Map<String, dynamic>.unmodifiable({
                ...Map<String, dynamic>.from(model),
                'url': loaded['baseURL'] != ''
                    ? loaded['baseURL']
                    : model['url'] != ''
                    ? model['url']
                    : provider['api'],
              }),
        ]);
      }
      ({Map<String, dynamic> value, DateTime at})? observedUsage;
      String? usageFailure;
      var signIn = '';
      if (provider['usage'] == true) {
        try {
          final usage = await runtime.call('usage', {
            'provider': provider['id'],
            'account': key,
          });
          if (usage is! Map) throw const FormatException('Invalid usage');
          signIn = usage['signIn'] is String ? usage['signIn'] : '';
          if (signIn == 'expired' ||
              usage['error'] is String &&
                  (usage['error'] as String).trim().isNotEmpty) {
            usageFailure = signIn == 'expired'
                ? 'authorization_required'
                : 'usage_unavailable';
          } else {
            observedUsage = (
              value: Map.unmodifiable(Map<String, dynamic>.from(usage)),
              at: DateTime.now(),
            );
          }
        } catch (_) {
          usageFailure = 'usage_unavailable';
        }
      }
      await _live(key, expected);
      if (models != null) {
        _catalogs[key] = (
          eligible: models,
          restricted: List.unmodifiable([
            for (final entry
                in (account['planRestrictedModels'] as List? ?? const [])
                    .whereType<Map>())
              if (entry['id'] is String && entry['name'] is String)
                Map<String, dynamic>.unmodifiable({
                  'id': entry['id'],
                  'apiId': entry['id'],
                  'name': entry['name'],
                }),
          ]),
        );
      }
      if (observedUsage != null) {
        _usage[key] = observedUsage.value;
        _queried[key] = observedUsage.at;
        if (provider['id'] == 'zcode') {
          final gift = ZcodeGiftExpiry.fromUsage(
            observedUsage.value,
            observedUsage.at,
          );
          if (gift.observedAt != null) {
            _gifts[key] = (owner: _giftOwner(expected), expiry: gift);
          }
        }
        final at = observedUsage.at;
        final evidence = <CreditExpiryEvidence>[
          ...nativeCreditEvidence(observedUsage.value, at),
          for (final b in pluginCreditExpiryBatches(
            observedUsage.value,
            const {},
            at,
            provider: provider['id'],
            queriedAt: at,
          ))
            if (b.sourceId.isEmpty)
              CreditExpiryEvidence(
                b.at,
                b.amount?.unit ?? b.reportedUnit ?? '',
                dateOnly: b.dateOnly,
                remaining: b.amount?.amount,
                observedAt: at,
              ),
        ];
        final owner = creditHistoryOwner(expected);
        if (updateCreditHistory(
          Map<String, dynamic>.of(_data),
          owner,
          evidence,
          at,
        )) {
          await edit((data) {
            final current = data['accounts']?[key];
            if (current is Map &&
                current['removed'] != true &&
                current['registrationId'] == expected['registrationId'] &&
                creditHistoryOwner(current) == owner) {
              updateCreditHistory(data, owner, evidence, at);
            }
          });
        }
      }
      if (!_sameRegistration(key, expected['registrationId'])) return;
      if (usageFailure != null &&
          signIn != 'renewed' &&
          (_errors[key] == 'authorization_required' ||
              _usage[key]?['signIn'] == 'expired'))
        usageFailure = 'authorization_required';
      _errors.remove(key);
      if (catalogFailed) _errors[key] = 'catalog_unavailable';
      if (usageFailure != null) {
        // Keep verified quantities and their original observation time.
        // Error strings may contain private response data; publish only
        // a stable failure and this attempt's native sign-in signal.
        // UI attention can retain known expiry, but a failed RPC cannot
        // replay an old renewal/expiry as a new event to NovaDesk.
        _usage[key] = Map.unmodifiable({
          ...?_usage[key],
          'error': 'Usage query unavailable',
          'signIn': signIn.isEmpty ? 'kept' : signIn,
        });
        _errors[key] = usageFailure;
      }
    } catch (_) {
      if (_sameRegistration(key, expected['registrationId'])) {
        _errors.putIfAbsent(key, () => 'account_unavailable');
      }
    }
  }

  /// Serializes only small facts commits, never a network call or a stream.
  Future<void> edit(void Function(Map<String, dynamic>) change) {
    final next = _writes.then((_) async {
      if (_closed) throw StateError('Account owner closed');
      final snapshot = await store.read();
      change(snapshot.data);
      snapshot.data['version'] = 1;
      try {
        await store.write(snapshot.revision, snapshot.data);
      } catch (_) {
        // A lost acknowledgement may follow a committed removal. Read
        // the durable facts before any cached consumer can keep using them.
        try {
          _data = (await store.read()).data;
        } catch (_) {
          _native = {}; // Unreadable facts cannot authorize an account.
        }
        if (!_closed) notifyListeners();
        rethrow;
      }
      _data = snapshot.data;
      if (!_closed) notifyListeners();
    });
    _writes = next.catchError((_) {});
    return next;
  }

  Future<void> _refreshAfterAccountChange() async {
    // An in-flight listing may have captured the previous registration.
    await _refreshing?.catchError((_) {});
    await refresh();
  }

  void _scheduleCredentialRefresh() {
    _eventTimer?.cancel();
    if (_closed) return;
    _eventTimer = Timer(const Duration(milliseconds: 500), () {
      unawaited(_refreshAfterAccountChange().catchError((_) {}));
    });
  }

  Future<void> remove(String key) async {
    await edit((data) {
      final row = (data['accounts'] as Map)[key] as Map;
      row['removed'] = true;
      for (final field in [
        'contacts',
        'manualContacts',
        'profileStatus',
        'profileCheckedAt',
      ]) {
        row.remove(field);
      }
      row['registrationId'] = newAccountRegistrationId();
    });
    await runtime.call('signOut', {
      'provider': key.split('#').first,
      'account': key,
    });
    _scheduleCredentialRefresh();
  }

  Future<void> authorizationSaved(
    String key, {
    String? expectedRegistrationId,
  }) async {
    final auth = await credentials.account(key);
    final provider = key.split('#').first;
    if (!enabledProviders.contains(provider))
      throw StateError('Provider unavailable');
    final identity = _identity(key, auth);
    _native[key] = auth;
    var rejected = false;
    await edit((data) {
      final rows =
          data.putIfAbsent('accounts', () => <String, dynamic>{}) as Map;
      final old = rows[key] as Map?;
      if (expectedRegistrationId != null &&
          (old == null ||
              old['removed'] == true ||
              old['registrationId'] != expectedRegistrationId)) {
        throw StateError('Account registration changed');
      }
      if (identity == null || old != null && !_sameIdentity(key, old, auth)) {
        final row = old ?? _adopted(key, auth);
        row['quarantine'] ??= 'native_identity_mismatch';
        rows[key] = row;
        rejected = true;
        return;
      }
      // Quota and models observed under the previous registration cannot
      // describe the newly saved login, even if it reused the same slot.
      _discard(key);
      _errors.remove(key);
      rows[key] =
          {
              ...?old,
              'provider': identity.provider,
              'uid': identity.uid,
              'realm': identity.realm,
              if (identity.accountId != null) 'accountId': identity.accountId,
              'label': _label(auth),
              'contacts': {
                ...?old?['contacts'] as Map?,
                ...AccountContacts.fromGrant(auth).fields,
              },
              'registrationId': newAccountRegistrationId(),
            }
            ..remove('profileCheckedAt')
            ..remove('profileStatus')
            ..remove('quarantine')
            ..remove('removed');
    });
    if (rejected) {
      _discard(key);
      throw StateError('Authorization changed the saved identity');
    }
    final row = _row(key);
    if (row == null) throw StateError('Account unavailable');
    final expected = Map<String, dynamic>.from(row);
    await _live(key, expected);
    if (auth['type'] == 'oauth' &&
        _providers[provider]?['accountProfile'] == true) {
      // Queue behind work for this slot without holding the sign-in dialog open.
      unawaited(
        runAccountTask(
          key,
          () => _readAccountProfile(key, expected),
        ).catchError((_) {}),
      );
    }
    _scheduleCredentialRefresh();
  }

  /// Checks the current native credential without renewing it. Model requests
  /// use this admission gate; the native fetch path owns their refresh.
  Future<void> verifyCredential(String key) async {
    final row = _row(key);
    if (!_active(key, row)) throw StateError('Account unavailable');
    await _live(key, Map<String, dynamic>.from(row!));
  }

  Future<Map<String, dynamic>> currentCredential(String key) async {
    final row = _row(key);
    if (!_active(key, row) || (row!['uid'] as String).isEmpty)
      throw StateError('Account unavailable');
    final expected = Map<String, dynamic>.from(row);
    await _live(key, expected);
    await runtime.call('keepSignedIn', {
      'provider': key.split('#').first,
      'account': key,
    });
    return _live(key, expected);
  }

  Future<void> _maintain() async {
    if (_closed || _maintaining || _refreshing != null) return;
    _maintaining = true;
    try {
      for (final account in accounts.where(
        (a) => a.active && a.uid.isNotEmpty,
      )) {
        if (_closed) break;
        try {
          await runAccountTask(account.key, () async {
            if (!_closed) await currentCredential(account.key);
          });
        } catch (_) {
          _errors[account.key] = 'renewal_unavailable';
        }
      }
    } finally {
      _maintaining = false;
    }
  }

  Map? _row(String key) => (_data['accounts'] as Map?)?[key] as Map?;

  bool _sameRegistration(String key, Object? registration) {
    final row = _row(key);
    return !_closed && row != null && row['registrationId'] == registration;
  }

  bool _ownsSlot(String key) => enabledProviders.contains(key.split('#').first);

  bool _active(String key, Map? row) =>
      !_closed &&
      row != null &&
      row['removed'] != true &&
      row['quarantine'] == null &&
      enabledProviders.contains(row['provider']) &&
      _sameIdentity(key, row, _native[key]);

  static bool _sameIdentity(String key, Map row, Map<String, dynamic>? auth) {
    final identity = _identity(key, auth);
    return identity != null &&
        row['provider'] == identity.provider &&
        row['uid'] == identity.uid &&
        row['realm'] == identity.realm &&
        (identity.accountId == null || row['accountId'] == identity.accountId);
  }

  static ({String provider, String uid, String realm, String? accountId})?
  _identity(String key, Map<String, dynamic>? auth) {
    if (auth == null || !{'oauth', 'api'}.contains(auth['type'])) return null;
    final provider = key.split('#').first;
    final uid = auth['uid'];
    if (uid != null && uid is! String) return null;
    if (uid is String && uid.isNotEmpty && uid.trim().isEmpty) return null;
    if (auth['type'] == 'oauth' &&
        (uid == null || (uid as String).trim().isEmpty))
      return null;
    final realm = _realm(provider, auth);
    if (realm == null) return null;
    // API keys have no verified official UID. Their stable native accountId
    // binds the key and prompt scope without treating the fingerprint as a UID.
    final String? accountId;
    if (uid == null || uid == '') {
      final value = auth['accountId'];
      if (value is! String || value.trim().isEmpty) return null;
      accountId = value;
    } else {
      accountId = null;
    }
    return (
      provider: provider,
      uid: uid as String? ?? '',
      realm: realm,
      accountId: accountId,
    );
  }

  static String? _realm(String provider, Map<String, dynamic> auth) {
    Object? site;
    try {
      final state = jsonDecode(auth['refresh'] as String);
      if (state is Map) site = state['site'];
    } catch (_) {}
    final metadata = auth['metadata'];
    site ??= metadata is Map ? metadata['site'] : null;
    if (provider == 'zcode')
      return {'bigmodel', 'zai'}.contains(site) ? site as String : null;
    if (provider == 'workbuddy') {
      final domain = auth['domain'];
      if (auth['type'] == 'api' && domain == null) return '';
      return domain is String && domain.trim().isNotEmpty ? domain : null;
    }
    final fixed = switch (provider) {
      'minimax-code' || 'trae-cn' || 'loomy' => 'cn',
      'minimax-code-global' || 'trae-global' => 'global',
      _ => null,
    };
    if (fixed != null) return fixed;
    final explicit = site ?? auth['domain'];
    return explicit == null
        ? ''
        : explicit is String
        ? explicit
        : null;
  }

  static Map<String, dynamic> _adopted(String key, Map<String, dynamic> auth) {
    final identity = _identity(key, auth);
    return {
      'provider': key.split('#').first,
      'uid': identity?.uid ?? (auth['uid'] is String ? auth['uid'] : ''),
      'realm': identity?.realm ?? '',
      if (identity?.accountId != null) 'accountId': identity!.accountId,
      'label': _label(auth),
      'contacts': AccountContacts.fromGrant(auth).fields,
      'registrationId': newAccountRegistrationId(),
      if (identity == null) 'quarantine': 'native_identity_mismatch',
    };
  }

  Future<void> _observe(Map<String, Map<String, dynamic>> native) async {
    if (_closed) return;
    _native = native;
    await edit((data) {
      final rows =
          data.putIfAbsent('accounts', () => <String, dynamic>{}) as Map;
      for (final entry in native.entries) {
        if (!_ownsSlot(entry.key)) continue;
        final row = rows.putIfAbsent(
          entry.key,
          () => _adopted(entry.key, entry.value),
        ) as Map;
        if (!_sameIdentity(entry.key, row, entry.value)) {
          row['quarantine'] ??= 'native_identity_mismatch';
        } else if (row['removed'] != true && row['quarantine'] == null) {
          if (row['label'] is String)
            row['label'] = AccountContacts.redactLabel(row['label']);
          if (row['profileCheckedAt'] == null) {
            row['contacts'] = {
              ...?row['contacts'] as Map?,
              ...AccountContacts.fromGrant(entry.value).fields,
            };
          }
        }
      }
    });
    for (final key in (_data['accounts'] as Map).keys.cast<String>()) {
      if (!_active(key, _row(key))) _discard(key);
    }
  }

  void _discard(String key) {
    _catalogs.remove(key);
    _usage.remove(key);
    _queried.remove(key);
    _gifts.remove(key);
    _errors[key] = 'account_unavailable';
  }

  Future<Map<String, dynamic>> _live(String key, Map expected) async {
    if (_closed) throw StateError('Account owner closed');
    Map<String, dynamic> auth;
    try {
      auth = await credentials.account(key);
    } catch (_) {
      if (_sameRegistration(key, expected['registrationId'])) {
        _native.remove(key);
        _discard(key);
        notifyListeners();
      }
      throw StateError('Account unavailable');
    }
    if (!_sameRegistration(key, expected['registrationId'])) {
      throw StateError('Account changed');
    }
    _native[key] = auth;
    final row = _row(key);
    if (row != null && !_sameIdentity(key, row, auth)) {
      _discard(key);
      await edit((data) {
        final current = (data['accounts'] as Map)[key] as Map?;
        if (current != null &&
            current['registrationId'] == expected['registrationId'] &&
            !_sameIdentity(key, current, auth))
          current['quarantine'] ??= 'native_identity_mismatch';
      });
      throw StateError('Native account identity changed');
    }
    if (!_active(key, row) ||
        row!['provider'] != expected['provider'] ||
        row['uid'] != expected['uid'] ||
        row['realm'] != expected['realm'] ||
        (row['uid'] == '' && row['accountId'] != expected['accountId'])) {
      throw StateError('Account changed');
    }
    return auth;
  }

  static String _label(Map<String, dynamic> auth) {
    for (final key in [
      'name',
      'cardName',
      'phoneLabel',
      'email',
      'accountId',
    ]) {
      final value = auth[key];
      if (value is String &&
          value.trim().isNotEmpty &&
          !(key == 'accountId' && auth['type'] == 'api'))
        return AccountContacts.redactLabel(value.trim());
    }
    final email = auth['metadata'] is Map ? auth['metadata']['email'] : null;
    if (email is String && email.trim().isNotEmpty)
      return AccountContacts.redactLabel(email.trim());
    return 'API key';
  }

  Future<void> close() async {
    _closed = true;
    _renewal?.cancel();
    _catalogTimer?.cancel();
    _eventTimer?.cancel();
    await _events?.cancel();
    await _writes;
    super.dispose();
  }
}
