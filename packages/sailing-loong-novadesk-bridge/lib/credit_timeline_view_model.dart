import 'package:flutter/foundation.dart';

import 'credit_timeline.dart';
import 'credit_expiry_history.dart';
import 'novadesk_usage.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';

String creditProviderLabel(String id) =>
    ManagedApp.values
        .where((a) => a.nativeProviders.contains(id))
        .firstOrNull
        ?.label ??
    id;

typedef TimelineSnapshot = ({
  CreditSource? active,
  bool billed,
  List<TimelineBucket> buckets,
  List<AccountExpiryRecord> dateOnly,
  List<AccountExpiryRecord> bySource,
});

/// Selected bar and expansion state do not change the time series.
class CreditTimelineViewModel extends ChangeNotifier {
  CreditTimelineViewModel(this.accounts, this.usage) {
    accounts.addListener(_refresh);
    usage.addListener(_refresh);
    _read();
  }

  final PluginAccounts accounts;
  final NovaDeskUsage usage;
  late CreditTimeline data;
  late List<CreditSource> sources;
  (DateTime, bool, CreditSource?, bool)? _selection;
  late TimelineSnapshot _snapshot;

  void _read() {
    _selection = null;
    data = CreditTimeline(accounts, usage.now);
    sources = data.sources.toList()
      ..sort(
        (a, b) => ('${creditProviderLabel(a.provider)} ${a.unit}').compareTo(
          '${creditProviderLabel(b.provider)} ${b.unit}',
        ),
      );
  }

  void _refresh() {
    _read();
    notifyListeners();
  }

  TimelineSnapshot snapshot(
    DateTime center, {
    required bool hourly,
    required CreditSource? source,
    required bool debit,
  }) {
    final active = sources.contains(source) ? source : null;
    final billed = data.bills(active) && debit;
    final date = usageDate(center);
    final selection = (date, hourly, active, billed);
    if (_selection == selection) return _snapshot;
    bool matches(AccountExpiryRecord r) =>
        active == null || creditSource(r) == active;
    _snapshot = (
      active: active,
      billed: billed,
      buckets: creditTimelineBuckets(
        data,
        usage,
        date,
        hourly: hourly,
        source: active,
        debit: billed,
      ),
      dateOnly: hourly
          ? data.records
                .where(
                  (r) =>
                      r.batch.dateOnly &&
                      usageDate(r.batch.at) == date &&
                      matches(r),
                )
                .toList(growable: false)
          : const <AccountExpiryRecord>[],
      bySource: data.future.where(matches).toList(growable: false),
    );
    _selection = selection;
    return _snapshot;
  }

  @override
  void dispose() {
    accounts.removeListener(_refresh);
    usage.removeListener(_refresh);
    super.dispose();
  }
}
