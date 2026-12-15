import 'package:flutter/foundation.dart';

import 'novadesk_usage.dart';

enum UsageMeasure {
  calls('请求次数', '次'),
  input('输入 tokens', 'tokens'),
  output('输出 tokens', 'tokens');

  const UsageMeasure(this.label, this.unit);
  final String label, unit;
  int row(LedgerCall call) => switch (this) {
    UsageMeasure.calls => call.finalAttempt ? 1 : 0,
    UsageMeasure.input => call.input,
    UsageMeasure.output => call.output,
  };
}

/// The ledger is already ordered inside each day. A filter change needs just
/// one traversal, even when the user expands thousands of matching requests.
class UsageDistributionViewModel {
  UsageDistributionSnapshot? _last;

  UsageDistributionSnapshot snapshot(
    NovaDeskUsage owner, {
    required int period,
    required DateTime? date,
    required int? hour,
    required String? account,
    required String? model,
    required UsageMeasure metric,
    required bool byAccount,
  }) {
    final week = owner.dates;
    final dates = period == 0 ? week : [week[period == 1 ? 6 : 5]];
    final days = dates.map(owner.day).whereType<UsageDay>().toList();
    final complete =
        days.length == dates.length && !dates.any(owner.unavailable);
    final selection = (
      date: date,
      hour: hour,
      model: model,
      account: account,
      metric: metric,
      byAccount: byAccount,
    );
    final previous = _last;
    if (previous != null &&
        previous.selection == selection &&
        previous.complete == complete &&
        listEquals(previous.days, days) &&
        listEquals(previous.dates, dates))
      return previous;
    return _last = UsageDistributionSnapshot(dates, days, complete, selection);
  }
}

typedef _Selection = ({
  DateTime? date,
  int? hour,
  String? model,
  String? account,
  UsageMeasure metric,
  bool byAccount,
});

class UsageDistributionSnapshot {
  UsageDistributionSnapshot(
    this.dates,
    this.days,
    this.complete,
    this.selection,
  ) {
    final (:date, :hour, :model, :account, :metric, :byAccount) = selection;
    final first = model == null && account == null;
    final unknown =
        (model == null || model.isEmpty) &&
        (account == null || account.isEmpty);
    final values = <LedgerCall>[];
    final groups = <String, int>{};
    final overall = _Counts(), assigned = _Counts(), selected = _Counts();
    for (final day in days.reversed) {
      if (date != null && date != day.date) continue;
      if (hour == null) {
        overall.add(day.totals);
      } else {
        for (final h in day.hours) {
          if (h.at.hour == hour) overall.add(h.totals);
        }
      }
      for (final call in day.calls) {
        if (hour != null && hour != call.at.hour) continue;
        assigned.include(call);
        if ((model != null && call.model != model) ||
            (account != null && call.account != account))
          continue;
        selected.include(call);
        if (metric != UsageMeasure.calls || call.finalAttempt) values.add(call);
        final key = byAccount ? call.account : call.model;
        final n = metric.row(call);
        if (n > 0) groups[key] = (groups[key] ?? 0) + n;
      }
    }
    int gap(UsageMeasure m) => (overall[m] - assigned[m]).clamp(0, overall[m]);
    if (unknown && gap(metric) > 0)
      groups[''] = (groups[''] ?? 0) + gap(metric);
    _totals = {
      for (final m in UsageMeasure.values)
        m: first ? overall[m] : selected[m] + (unknown ? gap(m) : 0),
    };
    failed = first ? overall.failed : selected.failed;
    reconciled = complete && assigned[metric] <= overall[metric];
    ranked = List.unmodifiable(
      groups.entries.toList()..sort((a, b) => b.value.compareTo(a.value)),
    );
    requests = List.unmodifiable(values);
  }
  final List<DateTime> dates;
  final List<UsageDay> days;
  final _Selection selection;
  final bool complete;
  late final List<LedgerCall> requests;
  late final List<MapEntry<String, int>> ranked;
  late final Map<UsageMeasure, int> _totals;
  late final int failed;
  late final bool reconciled;
  int total(UsageMeasure metric) => _totals[metric]!;
}

class _Counts {
  int calls = 0, input = 0, output = 0, failed = 0;
  void add(CallTotals t) {
    calls += t.calls;
    input += t.input;
    output += t.output;
    failed += t.failed;
  }

  void include(LedgerCall c) {
    if (c.finalAttempt) {
      calls++;
      if (c.status == '最终失败') failed++;
    }
    input += c.input;
    output += c.output;
  }

  int operator [](UsageMeasure metric) => switch (metric) {
    UsageMeasure.calls => calls,
    UsageMeasure.input => input,
    UsageMeasure.output => output,
  };
}
