import 'dart:async';

import 'package:flutter/foundation.dart';

import 'app_model_access.dart';
import 'application_quota.dart';
import 'application_account_fields.dart';
import 'credit_expiry_history.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_model_catalog.dart';
import 'plugin_model_service.dart';
import 'plugin_rewards.dart';

/// A consistent display snapshot shared by the directory, detail and account
/// tables. It never authorizes requests. Commands check the live registration.
class ApplicationsViewModel extends ChangeNotifier {
  ApplicationsViewModel(this.rewards, this.models) {
    owner?.addListener(_schedule);
    models?.addListener(_schedule);
    _read();
  }

  final PluginRewards? rewards;
  final PluginModelService? models;
  PluginAccounts? get owner => rewards?.accounts ?? models?.accounts;
  late List<PluginAccount> accounts;
  late Map<ManagedApp, ApplicationSnapshot> _apps;
  late Map<String, String> accountNames;
  late Map<AccountRegistration, AccountRowSnapshot> rows;
  ApplicationSnapshot operator [](ManagedApp app) => _apps[app]!;
  Set<ManagedApp> filter(List<ManagedApp> apps, String query) => apps
      .where((a) => '${a.label} ${a.region}'.toLowerCase().contains(query))
      .toSet();

  Timer? _boundary;
  bool _scheduled = false, _closed = false;

  // A single edit can notify both repositories in the same event.
  void _schedule() {
    if (_scheduled || _closed) return;
    _scheduled = true;
    scheduleMicrotask(() {
      if (_closed) return;
      _scheduled = false;
      _read();
      notifyListeners();
    });
  }

  void _read() {
    final now = DateTime.now();
    final service = models;
    accounts = List.unmodifiable(owner?.accounts ?? const <PluginAccount>[]);
    final history = accounts.isEmpty
        ? const <AccountExpiryRecord>[]
        : owner!.expiryHistory;
    final catalog = service?.catalog ?? const <PluginModel>[];
    final rules = catalog.isEmpty ? const {} : service!.routingSettings;
    final members = <ManagedApp, List<PluginAccount>>{};
    final records = <ManagedApp, List<AccountExpiryRecord>>{};
    final labels = <String, String>{}, duplicates = <String, int>{};
    for (final a in accounts) {
      final app = ManagedApp.forProvider(a.provider);
      if (app == null) continue;
      (members[app] ??= []).add(a);
      final label = a.label;
      labels[a.key] = label;
      duplicates[label] = (duplicates[label] ?? 0) + 1;
    }
    accountNames = Map.unmodifiable({
      for (final e in labels.entries)
        e.key: duplicates[e.value] == 1 ? e.value : '${e.value} · ${e.key}',
    });
    for (final r in history) {
      final app = ManagedApp.forProvider(r.provider);
      if (app != null) (records[app] ??= []).add(r);
    }
    final candidates = rewards?.candidates ?? const <PluginAccount>[];
    _apps = {
      for (final app in ManagedApp.values)
        app: ApplicationSnapshot(
          app,
          members[app] ?? const [],
          records[app] ?? const [],
          catalog,
          rules,
          candidates,
          now,
          ready: service?.catalogReady ?? false,
          failed: service?.catalogFailed ?? false,
        ),
    };
    rows = Map.unmodifiable({
      for (final snapshot in _apps.values)
        for (final a in snapshot.members)
          a.registration: AccountRowSnapshot(
            a,
            now,
            snapshot.directory,
            models,
            available: snapshot.modelsByAccount[a.registration] ?? const [],
          ),
    });
    _boundary?.cancel();
    if (accounts.isEmpty) return;
    var next = DateTime(now.year, now.month, now.day + 1);
    for (final row in _apps.values) {
      final end = row.quota.future.firstOrNull?.batch.end;
      if (end != null && end.isBefore(next)) next = end;
    }
    _boundary = Timer(next.difference(now), _schedule);
  }

  @override
  void dispose() {
    _closed = true;
    _boundary?.cancel();
    owner?.removeListener(_schedule);
    models?.removeListener(_schedule);
    super.dispose();
  }
}

class ApplicationSnapshot {
  ApplicationSnapshot(
    ManagedApp app,
    List<PluginAccount> accounts,
    List<AccountExpiryRecord> history,
    List<PluginModel> catalog,
    Map rules,
    List<PluginAccount> eligible,
    DateTime now, {
    required bool ready,
    required bool failed,
  }) : members = List.unmodifiable(accounts),
       quota = ApplicationQuota(app, accounts, history, now),
       scope = Set.unmodifiable(accounts.map((a) => a.registration)),
       issue = accounts
           .where(
             (a) =>
                 !a.active ||
                 a.error == 'authorization_required' ||
                 a.usage?['signIn'] == 'expired',
           )
           .firstOrNull,
       directory = List.unmodifiable(
         catalog.where(
           (m) =>
               m.official &&
               m.sourceProviders.any(app.nativeProviders.contains),
         ),
       ),
       empty = appModelAccess(
         app.nativeProviders,
         accounts,
         catalogReady: ready,
         catalogFailed: failed,
       ) {
    final available = <String, Set<String>>{};
    final byRegistration = <AccountRegistration, List<PluginModel>>{};
    var allowed = 0;
    for (final model in directory) {
      if (model.sourceProviders.any(
        (provider) =>
            app.nativeProviders.contains(provider) &&
            appModelAllowed(rules, provider, model.id),
      ))
        allowed++;
      for (final binding in model.bindings) {
        final account = binding.account;
        if (!app.nativeProviders.contains(account.provider) ||
            !binding.available)
          continue;
        if ((available[model.id] ??= {}).add(account.key)) {
          (byRegistration[account.registration] ??= []).add(model);
        }
      }
    }
    usable = Map.unmodifiable({
      for (final e in available.entries)
        e.key: Set<String>.unmodifiable(e.value),
    });
    modelsByAccount = Map.unmodifiable({
      for (final e in byRegistration.entries)
        e.key: List<PluginModel>.unmodifiable(e.value),
    });
    modelsLabel = directory.isEmpty ? empty.summary : '开放模型 $allowed';
    candidates = Set.unmodifiable(
      eligible.map((a) => a.registration).where(scope.contains),
    );
  }
  final List<PluginAccount> members;
  final List<PluginModel> directory;
  final Set<AccountRegistration> scope;
  final ApplicationQuota quota;
  final AppModelAccess empty;
  final PluginAccount? issue;
  late final Map<String, Set<String>> usable;
  late final Map<AccountRegistration, List<PluginModel>> modelsByAccount;
  late final String modelsLabel;
  late final Set<AccountRegistration> candidates;
}
