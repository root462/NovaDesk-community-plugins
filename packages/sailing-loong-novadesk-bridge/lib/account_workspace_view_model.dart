import 'claim_receipt.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_rewards.dart';
import 'workspace_expiry_week.dart';

/// Search and filtering use the identities in this revision of the registry.
/// A receipt cannot migrate to another account when the screen is sorted.
class AccountWorkspaceViewModel {
  AccountWorkspaceViewModel(this.accounts);
  final List<WorkspaceAccount> accounts;
  late final byId = {for (final a in accounts) a.entry.id: a};
  late final attention = accounts
      .where((a) => a.entry.needsAttention)
      .toList(growable: false);
  late final apps = accounts.map((a) => a.app).toSet();
  late final _text = {
    for (final a in accounts)
      a.entry.id:
          '${a.entry.label} ${a.entry.identity} ${a.entry.plan ?? ''} ${a.app.label} ${a.app.region}'
              .toLowerCase(),
  };
  late final _expiries = [
    for (final a in accounts)
      for (final b in a.entry.expiryBatches)
        (
          account: a,
          at: b.at.toLocal(),
          amount: b.amount,
          dateOnly: a.entry.dateOnlyExpiries.contains(b),
        ),
  ]..sort((a, b) => a.at.compareTo(b.at));

  Iterable<WorkspaceExpiryBatch> expiry(
    DateTime now, {
    ManagedApp? app,
    String query = '',
  }) sync* {
    for (final batch in _expiries) {
      final a = batch.account;
      if (app != null && a.app != app) continue;
      if (!_text[a.entry.id]!.contains(query)) continue;
      final t = batch.at;
      if ((batch.dateOnly ? DateTime(t.year, t.month, t.day + 1) : t).isAfter(
        now,
      ))
        yield batch;
    }
  }

  Iterable<WorkspaceExpiryBatch> upcoming(DateTime now) {
    final end = DateTime(now.year, now.month, now.day + 7);
    return expiry(now).takeWhile((b) => b.at.isBefore(end)).take(3);
  }

  late final _receipts = [
    for (final a in accounts)
      for (final receipt in [
        if (a.entry.receipt case final latest?) latest,
        ...a.entry.previousReceipts,
      ])
        (account: a, receipt: receipt, when: _time(receipt)),
  ]..sort((a, b) => b.when.compareTo(a.when));
  static int _time(ClaimReceipt r) =>
      (r.confirmedAt ?? r.observedAt ?? DateTime.tryParse(r.day ?? ''))
          ?.millisecondsSinceEpoch ??
      0;

  List<({WorkspaceAccount account, ClaimReceipt receipt, int when})> receipts(
    List<WorkspaceAccount> rows,
  ) {
    final ids = rows.map((a) => a.entry.id).toSet();
    return _receipts
        .where((r) => ids.contains(r.account.entry.id))
        .toList(growable: false);
  }

  RewardActivitySnapshot activity(
    PluginRewards? owner,
    ManagedApp? app,
    String query, {
    required bool all,
    required bool receiptsOnly,
  }) {
    final sources = {
      for (final a in owner?.accounts.accounts ?? const <PluginAccount>[])
        '${ManagedApp.forProvider(a.provider)?.name}/${a.key}': a,
    };
    final eligible = owner?.candidates.map((a) => a.registration).toSet() ?? {};
    final reasons = <String, String>{},
        actionable = <String>{},
        refs = <AccountRegistration>{};
    final rows = <WorkspaceAccount>[];
    for (final a in accounts) {
      if (app != null && app != a.app) continue;
      final entry = a.entry, id = entry.id;
      final account = sources[id];
      final reason = account == null
          ? entry.hasRewards
                ? entry.statusLabel ?? entry.status
                : '此应用未提供辅助签到'
          : owner!.participationReason(account, eligible);
      if (!_text[id]!.contains(query) && !reason.toLowerCase().contains(query))
        continue;
      reasons[id] = reason;
      if (account != null) refs.add(account.registration);
      final candidate = eligible.contains(account?.registration);
      if (entry.rewardAction != null &&
          (owner == null ||
              candidate ||
              account != null && owner.needsOfficialVerification(account)))
        actionable.add(id);
      if (receiptsOnly
          ? entry.receipt != null
          : query.isNotEmpty ||
                all ||
                candidate ||
                entry.hasRewards &&
                    (entry.needsAttention ||
                        actionable.contains(id) ||
                        entry.resolution != null))
        rows.add(a);
    }
    return (rows: rows, refs: refs, reasons: reasons, actionable: actionable);
  }
}

typedef RewardActivitySnapshot = ({
  List<WorkspaceAccount> rows,
  Set<AccountRegistration> refs,
  Map<String, String> reasons,
  Set<String> actionable,
});
