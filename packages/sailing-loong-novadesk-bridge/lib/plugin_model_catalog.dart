import 'dart:convert';

import 'package:crypto/crypto.dart';

import 'model_names.dart';
import 'official_model_directory.dart';
import 'personal_plan_schedule.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'plugin_model_quota.dart';

export 'plugin_model_quota.dart' show ModelQuotaStatus;

enum AutoRoutingPriority {
  modelOrder,
  creditExpiry;

  static const _key = 'autoPriority';

  static AutoRoutingPriority fromSettings(Map settings) =>
      values.asNameMap()[settings[_key]] ?? modelOrder;

  void saveTo(Map<String, dynamic> settings) => settings[_key] = name;
}

class PluginModelGrant {
  PluginModelGrant(this.account, this.token, this.enabled);
  final PluginAccount account;
  final String token;
  final bool enabled;
  bool get authorizationRequired =>
      !account.active || account.error == 'authorization_required';
  bool get available => enabled && !authorizationRequired;
}

class PluginModelBinding {
  PluginModelBinding(
    this.grant,
    this.native,
    this.quota, {
    this.appAllowsModel = true,
    this.fundingAllowed = true,
    this.withinOpeningHours = true,
    this.onlyGiftFunds = false,
  });
  final PluginModelGrant grant;
  final Map<String, dynamic> native;
  final bool appAllowsModel, fundingAllowed, withinOpeningHours, onlyGiftFunds;
  bool get enabled => appAllowsModel && fundingAllowed;
  final PluginModelQuota quota;
  PluginAccount get account => grant.account;
  String get nativeId => native['id'];
  bool get generatesImages =>
      native['outputs'] is List &&
      (native['outputs'] as List).contains('image');
  bool get decides => native['decides'] == true;
  bool get supportsChat => !imageOnly && !decides;
  bool get imageOnly =>
      generatesImages && !(native['outputs'] as List).contains('text');
  String get exportedId =>
      'accounts/${Uri.encodeComponent(account.key)}/${account.provider}/$nativeId';
  bool get giftOnly => account.provider == 'zcode' && _trialId(nativeId);
  ModelQuotaStatus get status => quota.status;
  PluginCreditExpiry? get expiry => quota.expiry;
  bool get available =>
      enabled &&
      withinOpeningHours &&
      grant.available &&
      !{ModelQuotaStatus.exhausted, ModelQuotaStatus.expired}.contains(status);

  int compareQuota(PluginModelBinding other) {
    if (available != other.available) return available ? -1 : 1;
    final left = expiry?.at, right = other.expiry?.at;
    if (left == null) return right == null ? 0 : 1;
    return right == null ? -1 : left.compareTo(right);
  }
}

/// Match a particular account batch, including later deadlines and excluded
/// zero-rate models. Two indistinguishable batches cannot prove an allocation.
List<String> spendableModels(
  List<PluginModel> catalog,
  PluginAccount account,
  PluginCreditExpiry batch,
  List<PluginCreditExpiry> accountBatches,
  DateTime now,
) => [
  for (final option in batchModelOptions(
    catalog,
    account,
    batch,
    accountBatches,
    now,
  ))
    if (option.usable) option.model.name,
];

List<({PluginModel model, bool usable})> batchModelOptions(
  List<PluginModel> catalog,
  PluginAccount account,
  PluginCreditExpiry batch,
  List<PluginCreditExpiry> accountBatches,
  DateTime now,
) {
  bool same(PluginCreditExpiry other) =>
      other.at.isAtSameMomentAs(batch.at) &&
      other.amount?.unit == batch.amount?.unit &&
      other.amount?.amount == batch.amount?.amount;
  if (batch.amount == null ||
      !batch.at.isAfter(now) ||
      accountBatches.where(same).length != 1)
    return [];
  bool matches(PluginModelBinding binding) {
    if (binding.account.registration != account.registration ||
        !binding.appAllowsModel ||
        !binding.fundingAllowed ||
        binding.grant.authorizationRequired ||
        {
          ModelQuotaStatus.exhausted,
          ModelQuotaStatus.expired,
        }.contains(binding.status) ||
        (binding.native['free'] == true && !binding.giftOnly))
      return false;
    final rate = binding.native['rate'];
    if (account.provider == 'workbuddy' && rate is num && rate <= 0)
      return false;
    final windows = binding.quota.expiringWindows
        .where(
          (w) =>
              account.provider != 'workbuddy' ||
              rate is num && rate > 0 ||
              (w['models'] as List?)?.isNotEmpty == true ||
              (w['notModels'] as List?)?.isNotEmpty == true ||
              (w['model'] as String?)?.isNotEmpty == true,
        )
        .toList();
    return pluginCreditExpiryBatches(
      {'windows': windows},
      const {},
      now,
    ).any(same);
  }

  final options = <({PluginModel model, bool usable})>[];
  for (final model in catalog.where((m) => m.official && m.published)) {
    final sources = model.bindingsFor(account).where(matches).toList();
    if (sources.isNotEmpty)
      options.add((model: model, usable: sources.any((b) => b.available)));
  }
  return options;
}

class PluginModel {
  PluginModel(
    this.id,
    this.name,
    this.official,
    this.bindings, {
    this.published = false,
    this.previousPublishedIds = const {},
    this.planRestrictedAccounts = const [],
    DateTime? observedAt,
  }) : observedAt = observedAt ?? DateTime.now();
  final DateTime observedAt;
  final String id;
  final String name;
  final bool official;
  final bool published;
  final Set<String> previousPublishedIds;
  final List<PluginModelBinding> bindings;
  final List<PluginAccount> planRestrictedAccounts;
  late final List<PluginAccount> listedAccounts = List.unmodifiable(
    {
      for (final b in bindings) b.account.registration: b.account,
      for (final a in planRestrictedAccounts) a.registration: a,
    }.values,
  );
  late final Set<String> sourceProviders = Set.unmodifiable(
    listedAccounts.map((a) => a.provider),
  );
  late final _restricted = {
    for (final a in planRestrictedAccounts) a.registration,
  };
  bool restrictedFor(PluginAccount account) =>
      _restricted.contains(account.registration);

  // All indexes live exactly as long as the catalog snapshot they describe.
  late final Map<AccountRegistration, List<PluginModelBinding>>
  _bindingsByAccount = _indexBindings();
  Map<AccountRegistration, List<PluginModelBinding>> _indexBindings() {
    final result = <AccountRegistration, List<PluginModelBinding>>{};
    for (final b in bindings) {
      (result[b.account.registration] ??= []).add(b);
    }
    return {for (final e in result.entries) e.key: List.unmodifiable(e.value)};
  }

  List<PluginModelBinding> bindingsFor(PluginAccount account) =>
      _bindingsByAccount[account.registration] ?? const [];

  late final Map<AccountPlan, List<PluginModelBinding>> plans = _groupPlans();

  final _planAccounts = <AccountPlan?, Map<String, List<PluginModelBinding>>>{};
  Map<String, List<PluginModelBinding>> accountsForPlan(AccountPlan? plan) =>
      _planAccounts.putIfAbsent(plan, () {
        final result = <String, List<PluginModelBinding>>{};
        final entries = plan == null
            ? bindings
            : plans[plan] ?? const <PluginModelBinding>[];
        for (final binding in entries) {
          (result[binding.account.key] ??= []).add(binding);
        }
        return Map.unmodifiable({
          for (final e in result.entries)
            e.key: List<PluginModelBinding>.unmodifiable(e.value),
        });
      });

  Map<AccountPlan, List<PluginModelBinding>> _groupPlans() {
    final groups = <AccountPlan, List<PluginModelBinding>>{};
    for (final binding in bindings) {
      final windows = <AccountPlan, List<Map<String, dynamic>>>{};
      for (final w in binding.quota.windows) {
        (windows[binding.account.planForWindow(w)] ??= []).add(w);
      }
      if (windows.isEmpty ||
          windows.values.every(
            (list) => list.every((w) => w['aside'] == true),
          )) {
        (groups[binding.account.plan] ??= []).add(binding);
        continue;
      }
      for (final entry in windows.entries) {
        if (entry.value.every((w) => w['aside'] == true) && windows.length > 1)
          continue;
        final quota = windows.length == 1
            ? binding.quota
            : pluginModelQuota(
                {'windows': entry.value},
                binding.nativeId,
                observedAt,
              );
        (groups[entry.key] ??= []).add(
          PluginModelBinding(
            binding.grant,
            binding.native,
            quota,
            appAllowsModel: binding.appAllowsModel,
            fundingAllowed: binding.fundingAllowed,
            withinOpeningHours: binding.withinOpeningHours,
            onlyGiftFunds: binding.onlyGiftFunds,
          ),
        );
      }
    }
    return Map.unmodifiable({
      for (final e in groups.entries)
        e.key: List<PluginModelBinding>.unmodifiable(e.value),
    });
  }

  late final String groupId = groupIdFor(id);
  static String groupIdFor(String id) =>
      'loongpass-${sha256.convert(utf8.encode(id)).toString().substring(0, 20)}';
  bool get decides => bindings.any((b) => b.decides);
  bool get usesGroupId => generatesImages || decides;
  String get clientModelId => usesGroupId ? publicId : 'loongpass/$id';
  bool get generatesImages => bindings.any((b) => b.generatesImages);
  String get publicId => 'group/$groupId';
  late final int availableAccounts = bindings
      .where((b) => b.available)
      .map((b) => b.account.key)
      .toSet()
      .length;
  PluginModelBinding? get preferred =>
      published ? bindings.where((b) => b.available).firstOrNull : null;
  late final String searchText =
      '$id $name ${planRestrictedAccounts.map((a) => '${a.provider} ${a.label}').join(' ')} ${bindings.map((b) => '${b.nativeId} ${b.native['name'] ?? ''} ${b.account.plans.map((p) => p.name ?? '').join(' ')} ${b.account.provider} ${b.account.label} ${b.account.realm}').join(' ')}'
          .toLowerCase();
}

bool appModelAllowed(Map settings, String provider, String id) =>
    settings['applications']?[provider]?['models']?[id] != false;

bool appUsesGiftOnly(Map settings, String provider) =>
    provider == 'zcode' &&
    settings['applications']?[provider]?['giftOnly'] == true;

bool _trialId(Object? id) =>
    id is String && id.toLowerCase().endsWith('-trial');

/// Video, speech and transcription models give neither text nor an image.
/// As with video, their requests need a model and SDK context that native
/// polling has not been verified to carry, so they stay out of discovery and
/// admission. A model whose outputs were never said is kept.
bool supportedNativeModel(Map<String, dynamic> model) {
  final outputs = model['outputs'];
  return model['id'] is String &&
      (model['id'] as String).isNotEmpty &&
      (outputs is! List || !outputs.contains('video')) &&
      (model['outputsSaid'] != true ||
          outputs is List &&
              (outputs.contains('text') || outputs.contains('image')));
}

const modelRoutingVersion = 5;

/// Keep historical publication and ordering, including models currently offline.
Map<String, dynamic> upgradeModelRouting(Map settings) {
  final saved = Map<String, dynamic>.from(jsonDecode(jsonEncode(settings)));
  final Map<String, dynamic> routing;
  switch (saved['version']) {
    case modelRoutingVersion:
      return saved;
    case 4:
    case 3:
      routing = saved;
    case 2:
      routing = {'legacy': saved.remove('legacy') ?? {}, 'previous': saved};
    default:
      routing = {'legacy': saved};
  }
  for (final layer in [
    routing,
    if (routing['previous'] is Map) routing['previous'] as Map,
    if (routing['legacy'] is Map) routing['legacy'] as Map,
  ]) {
    layer.remove('accounts');
    layer.remove('models');
    layer.remove('defaultModelEnabled');
  }
  routing['version'] = modelRoutingVersion;
  return routing;
}

List<PluginModel> pluginModelCatalog(
  List<PluginModelGrant> grants,
  Map settings,
  DateTime now, {
  OfficialModelDirectory? directory,
}) {
  if (settings['version'] != modelRoutingVersion) {
    settings = upgradeModelRouting(settings);
  }
  final legacy = settings['legacy'] as Map? ?? {};
  final previous = settings['previous'] as Map? ?? {};
  final previousPublished = previous['published'] as Map? ?? {};
  final previousOrder = (previous['order'] as List?)?.whereType<String>();
  final legacyTargets = <String, Set<String>>{};
  final previousTargets = <String, Set<String>>{};
  final byId = <String, List<PluginModelBinding>>{};
  final restricted = <String, Map<AccountRegistration, PluginAccount>>{};
  final names = <String, String>{};
  final personalHours = PersonalPlanSchedule.fromRouting(settings);
  final official = <String>{};
  directory ??= OfficialModelDirectory.bundled;
  for (final grant in grants) {
    final usage = modelRoutingUsage(
      grant.account.provider,
      grant.account.models,
      grant.account.usage,
      now,
    );
    for (final native in grant.account.planRestrictedModels) {
      if (!directory.permits(grant.account.provider, native)) continue;
      final id = officialModelId(
        grant.account.provider,
        native,
        directory: directory,
      );
      if (id == null) continue;
      (restricted[id] ??= {})[grant.account.registration] = grant.account;
      byId.putIfAbsent(id, () => []);
      names[id] = id;
      official.add(id);
    }
    for (final native in grant.account.models.where(supportedNativeModel)) {
      final provider = grant.account.provider;
      if (!directory.permits(provider, native)) continue;
      final giftOnly =
          grant.account.zcodeGiftOnly || appUsesGiftOnly(settings, provider);
      final fundingAllowed =
          !giftOnly || (_trialId(native['id']) && _trialId(native['apiId']));
      final canonical = officialModelId(provider, native, directory: directory);
      final id = canonical ?? unverifiedModelId(native);
      final oldId = legacyModelId(provider, native);
      final previousId = previousModelId(provider, native);
      legacyTargets.putIfAbsent(oldId, () => {}).add(id);
      previousTargets.putIfAbsent(previousId, () => {}).add(id);
      if (canonical != null) {
        official.add(id);
        restricted[id]?.remove(grant.account.registration);
      }
      names[id] = canonical ?? native['name'] as String? ?? native['id'];
      byId
          .putIfAbsent(id, () => [])
          .add(
            PluginModelBinding(
              grant,
              native,
              pluginModelQuota(usage, native['id'], now),
              appAllowsModel: appModelAllowed(settings, provider, id),
              fundingAllowed: fundingAllowed,
              withinOpeningHours:
                  !grant.account.usesZcodePlanKey ||
                  (personalHours?.allows(now) ?? true),
              onlyGiftFunds: giftOnly,
            ),
          );
    }
  }
  // Live bindings disambiguate reused slots. For a missing source, a known
  // past model name can still carry the explicit group choice and order.
  for (final key in {
    ...?previousOrder,
    ...previousPublished.keys.whereType<String>(),
  }) {
    final id = officialModelIdForPreviousKey(key, directory: directory) ?? key;
    if (byId.containsKey(id)) previousTargets.putIfAbsent(key, () => {id});
  }
  final previousIds = <String, Set<String>>{};
  for (final entry in previousTargets.entries) {
    for (final id in entry.value) {
      previousIds.putIfAbsent(id, () => {}).add(entry.key);
    }
  }
  final order = <String>{
    ...?(settings['order'] as List?)?.whereType<String>(),
    ...?previousOrder?.expand((id) => previousTargets[id] ?? {id}),
    for (final id in (legacy['order'] as List? ?? const []).whereType<String>())
      ...legacyTargets[id] ?? {id},
  };
  final ids = {...order.where(byId.containsKey), ...byId.keys};
  return List.unmodifiable([
    for (final id in ids)
      PluginModel(
        id,
        names[id]!,
        official.contains(id),
        List.unmodifiable(
          byId[id]!..sort((a, b) {
            final quota = a.compareQuota(b);
            if (quota != 0) return quota;
            // Stable tie order avoids moving sessions or new requests between
            // equally expiring account identities when an unrelated row changes.
            final account = a.account.key.compareTo(b.account.key);
            return account != 0 ? account : a.nativeId.compareTo(b.nativeId);
          }),
        ),
        observedAt: now,
        planRestrictedAccounts: List.unmodifiable(
          restricted[id]?.values ?? const <PluginAccount>[],
        ),
        published:
            official.contains(id) &&
            (settings['published']?[id] ??
                (previousIds[id]?.any(
                      (key) => previousPublished[key] == true,
                    ) ??
                    false)),
        previousPublishedIds: {
          for (final key in previousIds[id] ?? const <String>{})
            if (key != id &&
                !byId.containsKey(key) &&
                previousTargets[key]!.length == 1 &&
                previousPublished[key] == true)
              key,
        },
      ),
  ]);
}
