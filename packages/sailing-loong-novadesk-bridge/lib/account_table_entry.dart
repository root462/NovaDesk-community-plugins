import 'package:flutter/widgets.dart';

import 'credit_amount.dart';
import 'credit_summary.dart';
import 'claim_receipt.dart';
import 'account_contacts.dart';

typedef AccountContactDetails = ({
  String? name,
  AccountContacts official,
  AccountContacts manual,
  String? status,
  Future<void> Function(String, String)? saveNote,
});

typedef ApplicationField = ({String value, String? note});

enum AccountAttention { none, actionRequired, awaitingVerification }

typedef AccountExpiryBatch = ({DateTime at, String? amount});

/// Immutable presentation snapshot. The owning platform supplies all facts and
/// explicit actions; searching, paging and opening details never perform I/O.
class AccountTableEntry {
  const AccountTableEntry({
    required this.id,
    required this.label,
    required this.identity,
    required this.balance,
    required this.status,
    required this.details,
    this.credits,
    this.expiringAmount,
    this.expiryAt,
    this.receipt,
    this.previousReceipts = const [],
    this.unconfirmedClaimTimes = const [],
    this.observedAt,
    this.preferenceId,
    this.sourceLabel,
    this.detailPlatform,
    this.plan,
    this.giftGrants = const [],
    this.officialId,
    this.contactDetails,
    this.deviceBinding,
    this.authorizationLabel,
    this.attention = AccountAttention.none,
    this.resolution,
    this.rewardAction,
    this.modelAccess,
    List<AccountExpiryBatch>? expiryBatches,
    this.appId,
    this.onActivate,
    this.onOpenDetails,
    this.onOpenUsage,
    this.notice,
    this.activationEnabled = true,
    this.hasCredits = true,
    this.hasRewards = true,
    this.accountSummary,
    this.applicationFields = const {},
    this.expiryDetails,
    this.expiryModels = const {},
    this.expiryModelActions = const {},
    this.dateOnlyExpiries = const {},
    this.actions,
    this.statusLabel,
    this.highlightStatus = false,
    this.modelStatus,
  }) : _expiryBatches = expiryBatches;
  final String id, label, identity, balance, status;
  final Widget details;
  final List<String> giftGrants;
  final CreditSummary? credits;
  final String? expiringAmount;
  final DateTime? expiryAt;
  final AccountAttention attention;
  final AccountContactDetails? contactDetails;
  final ({String label, VoidCallback run})? resolution;
  final ({String label, VoidCallback? run})? rewardAction;
  final Widget? modelAccess;
  final String? appId;
  final List<AccountExpiryBatch>? _expiryBatches;
  List<AccountExpiryBatch> get expiryBatches {
    if (_expiryBatches case final batches?) return batches;
    if (expiryAt case final at?) return [(at: at, amount: expiringAmount)];
    return [
      for (final batch in upcomingCreditBatches(credits))
        (at: batch.expiresAt, amount: '${accountPoints(batch.remaining)} 积分'),
    ];
  }

  bool get needsAttention => attention != AccountAttention.none;
  final bool activationEnabled;
  final bool hasCredits, hasRewards;
  final Map<String, ApplicationField> applicationFields;
  final String? accountSummary, statusLabel;
  final bool highlightStatus;
  final String? modelStatus;
  String? get listStatus =>
      needsAttention || highlightStatus ? statusLabel ?? status : null;
  final Widget? expiryDetails, actions;
  final Map<AccountExpiryBatch, List<String>> expiryModels;
  final Map<AccountExpiryBatch, Widget> expiryModelActions;
  final Set<AccountExpiryBatch> dateOnlyExpiries;
  final VoidCallback? onActivate, onOpenDetails, onOpenUsage;
  final String? notice;
  final ClaimReceipt? receipt;
  final List<ClaimReceipt> previousReceipts;
  final List<DateTime> unconfirmedClaimTimes;
  String get latestClaim => receipt?.display ?? '暂无已确认记录';
  final DateTime? observedAt;
  final String? preferenceId, sourceLabel;
  final String? detailPlatform,
      officialId,
      deviceBinding,
      authorizationLabel,
      plan;
  DateTime? get queriedAt => observedAt ?? credits?.observedAt;
  AccountTableEntry inApp(String appId, String appLabel) => AccountTableEntry(
    id: '$appId/$id',
    preferenceId: '$appId/$id',
    sourceLabel: appLabel,
    detailPlatform: detailPlatform,
    plan: plan,
    giftGrants: giftGrants,
    officialId: officialId,
    contactDetails: contactDetails,
    deviceBinding: deviceBinding,
    authorizationLabel: authorizationLabel,
    label: label,
    identity: identity,
    balance: balance,
    status: status,
    details: details,
    credits: credits,
    expiringAmount: expiringAmount,
    expiryAt: expiryAt,
    receipt: receipt,
    previousReceipts: previousReceipts,
    unconfirmedClaimTimes: unconfirmedClaimTimes,
    observedAt: observedAt,
    attention: attention,
    resolution: resolution,
    rewardAction: rewardAction,
    modelAccess: modelAccess,
    expiryBatches: _expiryBatches,
    appId: appId,
    onActivate: onActivate,
    onOpenDetails: onOpenDetails,
    onOpenUsage: onOpenUsage,
    notice: notice,
    activationEnabled: activationEnabled,
    hasCredits: hasCredits,
    hasRewards: hasRewards,
    accountSummary: accountSummary,
    applicationFields: applicationFields,
    expiryDetails: expiryDetails,
    expiryModels: expiryModels,
    expiryModelActions: expiryModelActions,
    dateOnlyExpiries: dateOnlyExpiries,
    actions: actions,
    statusLabel: statusLabel,
    highlightStatus: highlightStatus,
    modelStatus: modelStatus,
  );
  DateTime? get nextExpiry =>
      expiryAt ??
      _expiryBatches?.firstOrNull?.at ??
      upcomingCreditBatches(credits).firstOrNull?.expiresAt;
  String get upcomingExpiryText => nextExpiry == null
      ? '到期信息未知'
      : '${upcomingExpiryAmount == '—' ? '额度未知' : upcomingExpiryAmount} · ${accountDate(nextExpiry!)} 到期';
  String get upcomingExpiryAmount {
    if (expiringAmount != null) return expiringAmount!;
    if (_expiryBatches case final batches?) {
      final first = batches.firstOrNull;
      if (first == null ||
          batches.skip(1).any((b) => b.at.isAtSameMomentAs(first.at)))
        return '—';
      return first.amount ?? '—';
    }
    final batches = upcomingCreditBatches(credits);
    if (batches.isEmpty) return '—';
    final firstExpiry = batches.first.expiresAt;
    final amount = batches
        .where((b) => b.expiresAt.isAtSameMomentAs(firstExpiry))
        .fold<num>(0, (sum, b) => sum + b.remaining);
    return '${accountPoints(amount)} 积分';
  }
}

List<CreditExpiry> upcomingCreditBatches(CreditSummary? credits) {
  final now = DateTime.now();
  return [
    for (final batch in credits?.expiring ?? <CreditExpiry>[])
      if (batch.remaining > 0 && batch.expiresAt.isAfter(now)) batch,
  ]..sort((a, b) => a.expiresAt.compareTo(b.expiresAt));
}

String creditBalance(CreditSummary? summary) => summary == null
    ? '尚未查询'
    : summary.totalRemaining == null
    ? '余额未知'
    : '${accountPoints(summary.totalRemaining!)} 积分';
String accountDate(DateTime time) {
  final d = time.toLocal();
  String two(int v) => v.toString().padLeft(2, '0');
  return '${d.year}-${two(d.month)}-${two(d.day)}';
}

String accountTime(DateTime time) {
  final d = time.toLocal();
  return '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}
