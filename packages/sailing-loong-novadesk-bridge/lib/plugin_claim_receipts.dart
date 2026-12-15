import 'claim_receipt.dart';
import 'plugin_accounts.dart';
import 'zcode_rewards.dart';

DateTime? _date(Object? v) => v is String ? DateTime.tryParse(v) : null;
String? _text(Object? v) =>
    v is String && v.trim().isNotEmpty ? v.trim() : null;
String _unit(Map r) => _text(r['unit']) ?? '单位未知';
DateTime? _millis(Object? value) =>
    value is int && value > 0 && value < 8640000000000000
    ? DateTime.fromMillisecondsSinceEpoch(value)
    : null;
Iterable<Map> zcodeClaimGroups(Map reward) sync* {
  if (reward['claims'] case final Map claims) yield claims;
  if (reward['bindingHistory'] case final List history) {
    for (final previous in history.reversed.whereType<Map>()) {
      yield* zcodeClaimGroups(previous);
    }
  }
}

Iterable<ClaimReceipt> pluginClaimReceipts(PluginAccount a) sync* {
  final reward = a.facts['reward'] as Map? ?? const {};
  if (a.provider != 'zcode') {
    for (final r in [
      reward,
      ...(reward['history'] as List? ?? const []).reversed,
    ]) {
      if (r is Map && {'claimed', 'done'}.contains(r['status'])) {
        yield ClaimReceipt(
          amount: r['credit'] is num ? r['credit'] : null,
          unit: _unit(r),
          confirmedAt: _millis(r['confirmedAt']),
          observedAt: _millis(r['observedAt']),
          creditExpiresAt: _date(r['creditExpiresAt']),
          day: r['day'] is String ? r['day'] : null,
        );
      }
    }
    return;
  }
  yield* _zcodeReceipts(reward);
}

List<ClaimReceipt> _zcodeReceipts(Map reward) {
  final receipts = <ClaimReceipt>[];
  final seen = <String>{};
  for (final claims in zcodeClaimGroups(reward)) {
    for (final entry in claims.entries) {
      if (entry.value is! Map) continue;
      final latest = entry.value as Map;
      for (final c in [
        latest,
        ...(latest['attempts'] as List? ?? const []).reversed,
      ].whereType<Map>()) {
        if (c['state'] != 'claimed') continue;
        final instance = c['instance'];
        if (instance is String && !seen.add(instance)) continue;
        final p = instance is String
            ? zcodePlans(reward)
                  .where(
                    (p) =>
                        p['plan_id'] == entry.key &&
                        p['user_plan_id'] == instance,
                  )
                  .singleOrNull
            : null;
        final grant = p == null ? null : zcodeReceiptAmount(p);
        final confirmed =
            c['serviceCode'] == 0 &&
            c['httpStatus'] == 200 &&
            c['errorCode'] == null &&
            c['observedAt'] == null;
        receipts.add(
          ClaimReceipt(
            amount: zcodeUnits(c['credit']) ?? grant?.amount,
            unit: _text(c['unit']) ?? grant?.unit ?? '单位未知',
            confirmedAt: confirmed ? _millis(c['answeredAt']) : null,
            observedAt: _millis(c['observedAt']),
            creditExpiresAt: zcodeTime(c['endsAt'] ?? p?['ends_at'])?.toLocal(),
          ),
        );
      }
    }
  }
  int timestamp(ClaimReceipt r) =>
      (r.confirmedAt ?? r.observedAt)?.millisecondsSinceEpoch ?? 0;
  receipts.sort((a, b) => timestamp(b).compareTo(timestamp(a)));
  return receipts;
}
