import 'credit_amount.dart';
import 'account_plan_labels.dart';
import 'plugin_claim_receipts.dart';
import 'claim_receipt.dart';
import 'plugin_model_service.dart';
import 'account_table_entry.dart';
import 'application_quota.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'plugin_model_catalog.dart';

Map<String, ApplicationField> applicationAccountFields(
  PluginAccount a, {
  required DateTime now,
  List<PluginCreditExpiry>? expiryBatches,
  required Iterable<PluginModel> availableModels,
  required bool giftOnly,
  required String funding,
}) {
  ApplicationField cell(String value, [String? note]) =>
      (value: value, note: note);
  final windows = (a.usage?['windows'] as List? ?? const []).whereType<Map>();
  final wallets = applicationBalances(a, now);
  final balance = cell(
    wallets.isEmpty
        ? '未知'
        : wallets.entries.map((e) => quotaAmount(e.value, e.key)).join(' · '),
  );
  ApplicationField named(String name) {
    final win = windows.where((w) => w['name'] == name).singleOrNull;
    final b = win == null ? null : pluginWindowBalance(win);
    return cell(b == null ? '未知' : quotaAmount(b.amount, b.unit));
  }

  final batches = expiryBatches ?? a.creditExpiriesAt(now);
  final next = nextPluginCreditExpiry(batches);
  final expiry = cell(
    next == null ? '未知' : '${next.at.month} 月 ${next.at.day} 日',
    next == null
        ? null
        : next.amount == null
        ? '金额未知'
        : '${quotaAmount(next.amount!.amount, next.amount!.unit)} 到期',
  );
  final ids = availableModels.map((m) => m.id).toList();
  final model = cell(
    ids.firstOrNull ?? (a.catalogObserved ? '暂无可用模型' : '待核对'),
    ids.length > 1 ? '另有 ${ids.length - 1} 个模型' : null,
  );
  final authorization = cell(
    !a.active || a.error == 'authorization_required' ? '需要重新授权' : '已保存授权',
  );
  switch (a.provider) {
    case 'zcode':
      final plan = windows
          .where(
            (w) =>
                w['runsOutAt'] == null &&
                w['aside'] != true &&
                w['walletScope'] == 'account',
          )
          .toList();
      final personal = plan.firstWhere(
        (w) =>
            w['used'] is num &&
            (w['used'] > 0 ||
                (w['limit'] is num && w['limit'] > 0 && w['amount'] is num)),
        orElse: () => const {},
      );
      final used = personal['used'];
      return {
        '活动赠额剩余': cell(
          balance.value,
          next == null ? null : expiry.value + '到期',
        ),
        '个人套餐': used is num && used.isFinite && used >= 0 && used <= 100
            ? cell(
                '${accountPoints(100 - used)}%',
                personal['name']?.toString(),
              )
            : cell('未知'),
        '调用范围': !a.usesZcodePlanKey && (giftOnly || a.zcodeGiftOnly)
            ? cell('仅用赠送')
            : cell(a.usesZcodePlanKey ? '个人套餐' : '赠送优先', funding),
      };
    case 'codex':
      return {};
    case 'cloudflare-workers-ai':
      return {
        '账号状态': authorization,
        '剩余额度': wallets.isEmpty
            ? cell('暂无额度记录')
            : cell(balance.value, '官方统计可能延迟'),
        '可用模型': model,
      };
    case 'intern-inkstone':
      return {'账号状态': authorization, '剩余额度': cell('见端砚控制台'), '可用模型': model};
    case 'loomy':
      return {'今日赠送池': named('每日赠送积分'), '永久积分': named('永久积分'), '可用模型': model};
    case 'trae-cn':
      return {'积分余额': balance, '最近到期': expiry, '账号状态': authorization};
    default:
      return {'剩余额度': balance, '额度到期': expiry, '可用模型': model};
  }
}

/// Shared projection for an account row and its expiry actions. The view adds
/// callbacks but never has to join grants, ledger entries and receipt history.
class AccountRowSnapshot {
  AccountRowSnapshot(
    PluginAccount a,
    DateTime now,
    List<PluginModel> catalog,
    PluginModelService? models, {
    Iterable<PluginModel>? available,
  }) : batches = a.creditExpiriesAt(now),
       receipts = pluginClaimReceipts(a).toList(growable: false) {
    fields = applicationAccountFields(
      a,
      now: now,
      expiryBatches: batches,
      availableModels:
          available ??
          catalog.where(
            (m) => m.official && m.bindingsFor(a).any((b) => b.available),
          ),
      giftOnly:
          a.provider == 'zcode' &&
          (models?.giftOnlyForApp(a.provider) ?? false),
      funding: a.provider == 'zcode'
          ? accountFundsLabel(models, giftOnly: a.zcodeGiftOnly)
          : '',
    );
    options = [
      for (final batch in batches)
        batchModelOptions(catalog, a, batch, batches, now),
    ];
  }
  final List<PluginCreditExpiry> batches;
  final List<ClaimReceipt> receipts;
  late final Map<String, ApplicationField> fields;
  late final List<List<({PluginModel model, bool usable})>> options;
}
