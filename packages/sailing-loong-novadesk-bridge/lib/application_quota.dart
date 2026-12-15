import 'account_amount.dart';
import 'credit_amount.dart';
import 'credit_expiry_history.dart';
import 'credit_timeline.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'zcode_rewards.dart';

String quotaAmount(num amount, String unit) => groupAccountAmount(
  '${accountPoints(amount)} ${switch (unit) {
    'credits' => 'Credits',
    'neurons' => 'Neurons',
    _ => unit,
  }}',
);

/// Only add disjoint wallets, in their original unit. Model windows, percentages
/// and key usage are not account balances.
Map<String, num> applicationBalances(PluginAccount a, DateTime now) {
  if (!a.active ||
      a.error == 'authorization_required' ||
      a.usage?['signIn'] == 'expired')
    return {};
  if (a.provider == 'zcode') {
    final reward = a.facts['reward'];
    final current = a.usesZcodeRewardExpiry && reward is Map
        ? [
            for (final b in zcodeBuckets(reward))
              if (zcodeTime(b.expiresAt)?.isAfter(now) != false)
                (
                  unit: b.unit,
                  value: b.remaining,
                  identity: (
                    b.instance,
                    b.planId,
                    b.label,
                    b.periodStart,
                    b.expiresAt,
                    b.unit,
                  ),
                ),
          ]
        : [
            for (final b in a.creditExpiriesAt(now))
              (
                unit: b.amount?.unit ?? b.reportedUnit ?? '',
                value: b.amount?.amount,
                identity: (b.at, b.sourceId, b.amount?.unit ?? b.reportedUnit),
              ),
          ];
    final sums = <String, num>{}, unknown = <String>{}, seen = <Object>{};
    for (final b in current) {
      if (b.unit.isEmpty || b.unit == '单位未知') continue;
      if (b.value == null || !seen.add(b.identity)) {
        unknown.add(b.unit);
        continue;
      }
      sums.update(b.unit, (n) => n + b.value!, ifAbsent: () => b.value!);
    }
    sums.removeWhere((unit, _) => unknown.contains(unit));
    return sums;
  }
  final balance = a.creditBalance;
  return balance == null ? {} : {balance.unit: balance.amount};
}

String quotaPercent(double? ratio) =>
    ratio == null ? '—' : '${accountPoints(ratio * 100)}%';

/// Settlement and pre-expiry snapshots answer different questions. Keep the
/// latter out of the expiry-loss ledger and label their coverage separately.
class BatchUtilization {
  const BatchUtilization._(this.group, this.count, this.issued, this.left);

  factory BatchUtilization(CreditSourceTotals group) {
    if (group.settled.isNotEmpty) {
      return BatchUtilization._(
        group,
        group.settled.length,
        group.issued,
        group.unused,
      );
    }
    num issued = 0, left = 0;
    var count = 0;
    for (final row in group.rows) {
      final b = row.batch;
      if (b.sourceId.isEmpty ||
          b.observedAt?.isBefore(b.end) != true ||
          b.issued == null ||
          b.issued! <= 0 ||
          b.remaining == null ||
          b.remaining! < 0 ||
          b.remaining! > b.issued!)
        continue;
      issued += b.issued!;
      left += b.remaining!;
      count++;
    }
    return BatchUtilization._(group, count, count == 0 ? null : issued, left);
  }

  final CreditSourceTotals group;
  final num? issued;
  final num left;
  final int count;
  bool get observed => count > 0 && group.settled.isEmpty;
  double? get ratio =>
      observed ? (issued! - left) / issued! : group.utilization;

  String get coverage {
    if (ratio == null) {
      if (issued == 0) return '发放量为 0';
      if (group.rows.every((r) => r.batch.issued == null)) return '缺少发放量';
      return '缺少完整批次数据';
    }
    final n = count == group.rows.length
        ? '$count'
        : '$count / ${group.rows.length}';
    return '${observed ? '到期前观测' : '已结算'} · $n 批';
  }
}

class ApplicationQuota {
  ApplicationQuota(
    this.app,
    Iterable<PluginAccount> accounts,
    Iterable<AccountExpiryRecord> history,
    this.now,
  ) {
    final owners = <String, PluginAccount>{};
    for (final account in accounts.where(
      (a) => app.nativeProviders.contains(a.provider),
    )) {
      final owner = creditHistoryOwner(account.facts);
      final previous = owners[owner];
      if (previous == null ||
          (!previous.active && account.active) ||
          (previous.active == account.active &&
              (account.balanceObservedAt?.millisecondsSinceEpoch ?? -1) >
                  (previous.balanceObservedAt?.millisecondsSinceEpoch ?? -1)))
        owners[owner] = account;
    }
    balances.addEntries(
      owners.values.map((a) => MapEntry(a, applicationBalances(a, now))),
    );
    final lastDay = DateTime(now.year, now.month, now.day + 7);
    for (final a in owners.values) {
      for (final b in a.creditExpiriesAt(now)) {
        if (!b.end.isAfter(now) || b.amount?.amount == 0) continue;
        final line = (account: a, batch: b);
        future.add(line);
        if (b.at.isBefore(lastDay)) week.add(line);
      }
    }
    // A date-only grant stays valid through that day. Keep it separate from
    // grants with an explicit cutoff, including midnight on the following day.
    future.sort((a, b) {
      final byEnd = a.batch.end.compareTo(b.batch.end);
      return byEnd != 0 ? byEnd : a.batch.at.compareTo(b.batch.at);
    });
    week.sort((a, b) => a.batch.end.compareTo(b.batch.end));
    final byUnit = <String, List<AccountExpiryRecord>>{};
    final start = DateTime(now.year, now.month, now.day - 6);
    for (final r in history) {
      if (!app.nativeProviders.contains(r.provider) ||
          r.batch.at.isBefore(start) ||
          r.batch.end.isAfter(now))
        continue;
      byUnit.putIfAbsent(r.batch.unit, () => []).add(r);
    }
    for (final group in byUnit.entries) {
      past.add(
        BatchUtilization(
          CreditSourceTotals((
            provider: group.value.first.provider,
            unit: group.key,
          ), group.value),
        ),
      );
    }
  }
  final ManagedApp app;
  final DateTime now;
  final balances = <PluginAccount, Map<String, num>>{};
  final future = <({PluginAccount account, PluginCreditExpiry batch})>[];
  final week = <({PluginAccount account, PluginCreditExpiry batch})>[];
  final past = <BatchUtilization>[];
  bool get show => balances.isNotEmpty && app != ManagedApp.codex;
  late final Map<String, num> totals = _totals();
  Map<String, num> _totals() {
    final result = <String, num>{};
    for (final wallet in balances.values) {
      for (final e in wallet.entries) {
        result.update(e.key, (v) => v + e.value, ifAbsent: () => e.value);
      }
    }
    return Map.unmodifiable(result);
  }

  late final int confirmed = balances.values.where((m) => m.isNotEmpty).length;
  late final DateTime? lastObserved = _lastObserved();
  DateTime? _lastObserved() {
    final times = balances.keys
        .map((a) => a.balanceObservedAt)
        .whereType<DateTime>();
    return times.isEmpty ? null : times.reduce((a, b) => a.isAfter(b) ? a : b);
  }

  late final bool partial =
      totals.isEmpty ||
      totals.keys.any((u) => balances.values.any((m) => !m.containsKey(u)));
  List<({PluginAccount account, PluginCreditExpiry batch})> get next {
    if (week.isNotEmpty) return week;
    if (future.isEmpty) return [];
    final first = future.first.batch.at;
    return future
        .where(
          (r) =>
              r.batch.at.year == first.year &&
              r.batch.at.month == first.month &&
              r.batch.at.day == first.day,
        )
        .toList();
  }

  String get dueLabel =>
      week.isEmpty && future.isNotEmpty ? '最近已知到期' : '7 天内已知到期';
  Map<String, num> get dueAmounts => _amounts(next.map((r) => r.batch));

  /// The overview pairs a single cutoff with only the grants expiring then.
  /// The detail header deliberately covers the whole week or first day.
  ({PluginCreditExpiry batch, Map<String, num> amounts, bool partial})?
  get nearest {
    if (future.isEmpty) return null;
    final first = future.first.batch;
    final batches = future
        .map((r) => r.batch)
        .where(
          (b) =>
              b.dateOnly == first.dateOnly && b.at.isAtSameMomentAs(first.at),
        );
    return (
      batch: first,
      amounts: _amounts(batches),
      partial: batches.any((b) => b.amount == null),
    );
  }

  static Map<String, num> _amounts(Iterable<PluginCreditExpiry> batches) {
    final values = <String, num>{};
    for (final batch in batches) {
      final b = batch.amount;
      if (b != null)
        values.update(b.unit, (n) => n + b.amount, ifAbsent: () => b.amount);
    }
    return values;
  }

  bool get verifiedZero =>
      future.isEmpty &&
      !partial &&
      balances.isNotEmpty &&
      balances.values.every(
        (m) => m.isNotEmpty && m.values.every((v) => v == 0),
      );
  String get balanceLabel =>
      '${partial ? '已知' : ''}${app == ManagedApp.zcode ? '赠额余额' : '可用余额'}';
  String get rateNote =>
      past.isEmpty ? '暂无到期记录' : past.map((b) => b.coverage).join(' · ');
  String get rates => past.isEmpty
      ? '—'
      : past
            .map(
              (b) =>
                  '${past.length > 1 ? '${b.group.source.unit} ' : ''}${quotaPercent(b.ratio)}',
            )
            .join(' · ');
}
