import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'account_table_entry.dart';
import 'application_quota.dart';
import 'desktop_theme.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'workspace_controls.dart';

enum ApplicationMetric { balance, expiry, utilization }

String _day(DateTime at) => '${at.month} 月 ${at.day} 日';
String _values(Map<String, num> amounts) =>
    amounts.entries.map((e) => quotaAmount(e.value, e.key)).join(' · ');

class ApplicationHomeHeader extends StatelessWidget {
  const ApplicationHomeHeader({
    super.key,
    required this.app,
    required this.actions,
    this.quota,
    required this.onMetric,
  });
  final ManagedApp app;
  final List<Widget> actions;
  final ApplicationQuota? quota;
  final ValueChanged<ApplicationMetric> onMetric;
  @override
  Widget build(BuildContext context) {
    final t = context.theme.typography;
    final identity = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset(
          app.iconAsset,
          width: 44,
          height: 44,
          excludeFromSemantics: true,
        ),
        const SizedBox(width: 10),
        Flexible(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                child: Text(
                  app.navigationLabel,
                  style: t.display.sm.copyWith(
                    fontSize: 27,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -.7,
                  ),
                ),
              ),
              Text(
                app == ManagedApp.zcode ? '智谱 BigModel · 国内版' : app.region,
                style: t.body.xs.copyWith(
                  color: context.theme.colors.mutedForeground,
                ),
              ),
            ],
          ),
        ),
      ],
    );
    final buttons = Wrap(
      spacing: 6,
      runSpacing: 4,
      alignment: WrapAlignment.end,
      children: actions,
    );
    final q = quota;
    return LayoutBuilder(
      builder: (context, box) {
        final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
        final wide = box.maxWidth >= 685 * scale;
        final metrics = q != null && q.show
            ? ApplicationMetrics(q, onMetric)
            : null;
        if (wide)
          return Row(
            children: [
              identity,
              if (metrics != null) ...[
                const SizedBox(width: 20),
                Expanded(flex: 5, child: metrics),
              ] else
                const Spacer(),
              const SizedBox(width: 8),
              buttons,
            ],
          );
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (box.maxWidth >= 395 * scale)
              Row(
                children: [
                  Expanded(child: identity),
                  buttons,
                ],
              )
            else
              Wrap(
                spacing: 10,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [identity, buttons],
              ),
            if (metrics != null)
              Padding(padding: const EdgeInsets.only(top: 12), child: metrics),
          ],
        );
      },
    );
  }
}

class ApplicationMetrics extends StatelessWidget {
  const ApplicationMetrics(
    this.q,
    this.open, {
    super.key,
    this.overview = false,
    this.showLabels = true,
  });
  final ApplicationQuota q;
  final ValueChanged<ApplicationMetric> open;
  final bool overview, showLabels;
  static const headings = ['可用余额', '最近到期', '近 7 天利用率'];

  String _when(DateTime instant, {bool dateOnly = false}) {
    final local = instant.toLocal();
    final date = accountDate(local);
    final day = local.year == q.now.year ? date.substring(5) : date;
    return dateOnly ? day : '$day ${accountTime(local)}';
  }

  List<(String, String, String)> _overview() {
    final expiry = q.nearest;
    final observed = q.lastObserved;
    final due = expiry == null ? '' : _values(expiry.amounts);
    final coverage = q.confirmed == 0
        ? '暂无余额记录'
        : q.partial
        ? '已知 ${q.confirmed}/${q.balances.length} 个账号'
        : observed == null
        ? ''
        : '${accountDate(observed) == accountDate(q.now) ? accountTime(observed) : _when(observed, dateOnly: true)} 核对';
    return [
      (
        q.balanceLabel,
        q.totals.isEmpty ? '—' : _values(q.totals),
        !showLabels && q.app == ManagedApp.zcode
            ? '赠额${coverage.isEmpty ? '' : ' · $coverage'}'
            : coverage,
      ),
      (
        headings[1],
        due.isNotEmpty
            ? '${expiry!.partial ? '已知 ' : ''}$due'
            : q.verifiedZero
            ? '0'
            : '—',
        expiry == null
            ? (q.verifiedZero ? '余额为 0' : '暂无到期明细')
            : _when(expiry.batch.at, dateOnly: expiry.batch.dateOnly),
      ),
      (headings[2], q.rates, q.rateNote),
    ];
  }

  List<(String, String, String)> _detail() {
    final last = q.next.firstOrNull;
    final due = _values(q.dueAmounts);
    return [
      (
        q.balanceLabel,
        q.totals.isEmpty ? '—' : _values(q.totals),
        q.partial
            ? '${q.confirmed} / ${q.balances.length} 个账号有余额记录'
            : '${q.balances.length} 个账号合计',
      ),
      (
        q.dueLabel,
        due.isNotEmpty
            ? due
            : q.verifiedZero
            ? _values({for (final u in q.totals.keys) u: 0})
            : '—',
        last == null
            ? q.verifiedZero
                  ? '余额为 0'
                  : '暂无到期明细'
            : q.week.isEmpty
            ? '${_day(last.batch.at)} · ${q.next.length == 1 ? (last.account.nickname.isEmpty ? last.account.label : last.account.nickname) : '${q.next.length} 批'}'
            : '最早 ${_day(q.week.map((r) => r.batch.at).reduce((a, b) => a.isBefore(b) ? a : b))}',
      ),
      (headings[2], q.rates, q.rateNote),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final metrics = overview ? _overview() : _detail();
    return LayoutBuilder(
      builder: (context, box) {
        final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
        final columns = showLabels
            ? (box.maxWidth / (88 * scale)).floor().clamp(1, 3)
            : 3;
        const gap = 6.0;
        return Wrap(
          spacing: gap,
          runSpacing: 8,
          children: [
            for (final (i, m) in metrics.indexed)
              SizedBox(
                width: (box.maxWidth - gap * (columns - 1)) / columns,
                child: WorkspaceCell(
                  label: '查看${overview ? q.app.label : ''}${m.$1}明细',
                  key: ValueKey(
                    '${overview ? q.app.name : 'app'}-metric-${ApplicationMetric.values[i].name}',
                  ),
                  onPress: () => open(ApplicationMetric.values[i]),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (showLabels) ...[
                        Text(
                          '${m.$1} ›',
                          style: context.theme.typography.body.xs.copyWith(
                            color: context.theme.colors.mutedForeground,
                          ),
                        ),
                        const SizedBox(height: 2),
                      ],
                      _MetricAmount(
                        value: m.$2,
                        compact: overview,
                        warning: i == 1 && q.week.isNotEmpty,
                      ),
                      if (m.$3.isNotEmpty)
                        Text(
                          m.$3,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: context.theme.typography.body.xs.copyWith(
                            fontSize: 11,
                            color: context.theme.colors.mutedForeground,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

class _MetricAmount extends StatelessWidget {
  const _MetricAmount({
    required this.value,
    required this.warning,
    required this.compact,
  });
  final String value;
  final bool warning, compact;
  @override
  Widget build(BuildContext context) {
    final style = context.theme.typography.body.lg.copyWith(
      fontSize: compact ? 15 : 20,
      fontWeight: FontWeight.w600,
      color: warning ? context.desktopPalette.warning : null,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final unitStyle = context.theme.typography.body.xs.copyWith(
      fontSize: compact ? 11 : null,
      fontWeight: FontWeight.w500,
      color: context.theme.colors.mutedForeground,
    );
    final spans = <InlineSpan>[];
    for (final (i, part) in value.split(' · ').indexed) {
      if (i > 0) spans.add(const TextSpan(text: ' · '));
      final split = part.indexOf(' ');
      if (split > 0 &&
          num.tryParse(part.substring(0, split).replaceAll(',', '')) != null) {
        spans.add(TextSpan(text: part.substring(0, split)));
        spans.add(TextSpan(text: part.substring(split), style: unitStyle));
      } else if (part.endsWith('%')) {
        spans.add(TextSpan(text: part.substring(0, part.length - 1)));
        spans.add(TextSpan(text: '%', style: unitStyle));
      } else {
        spans.add(TextSpan(text: part));
      }
    }
    final text = Text.rich(TextSpan(children: spans), style: style);
    if (value.contains(' · ')) return text;
    return FittedBox(
      fit: BoxFit.scaleDown,
      alignment: Alignment.centerLeft,
      child: text,
    );
  }
}

Future<void> showApplicationQuota(
  BuildContext context,
  ApplicationMetric selected, {
  required Listenable updates,
  required ApplicationQuota Function() read,
  ValueChanged<PluginAccount>? openAccount,
}) {
  return showFDialog<void>(
    context: context,
    builder: (context, style, animation) => FDialog(
      animation: animation,
      constraints: const BoxConstraints(minWidth: 200, maxWidth: 510),
      builder: (ctx, _) => StatefulBuilder(
        builder: (ctx, change) => ListenableBuilder(
          listenable: updates,
          builder: (ctx, _) {
            final q = read();
            Widget item(String label, String value, {PluginAccount? account}) =>
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Expanded(
                        child: account != null && openAccount != null
                            ? WorkspaceAction(label, () {
                                Navigator.pop(ctx);
                                openAccount(account);
                              }, link: true)
                            : Text(label),
                      ),
                      const SizedBox(width: 8),
                      Flexible(child: Text(value, textAlign: TextAlign.end)),
                    ],
                  ),
                );
            Widget expiryItem(
              ({PluginAccount account, PluginCreditExpiry batch}) r,
            ) => item(
              '${r.account.label} · ${r.batch.dateOnly ? _day(r.batch.at) : '${_day(r.batch.at)} ${accountTime(r.batch.at)}'}',
              r.batch.amount == null
                  ? '金额未知'
                  : quotaAmount(r.batch.amount!.amount, r.batch.amount!.unit),
              account: r.account,
            );
            final missing = q.balances.keys.where(
              (a) =>
                  !q.future.any((r) => r.account.key == a.key) &&
                  !(q.balances[a]!.isNotEmpty &&
                      q.balances[a]!.values.every((n) => n == 0)),
            );
            return Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    '${q.app.navigationLabel} 额度明细',
                    style: ctx.theme.typography.display.sm,
                  ),
                  const SizedBox(height: 8),
                  WorkspaceTabs(
                    const ['余额', '到期批次', '到期批次利用率'],
                    selected.index,
                    (i) => change(() => selected = ApplicationMetric.values[i]),
                  ),
                  Flexible(
                    child: SingleChildScrollView(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (selected == ApplicationMetric.balance) ...[
                            item(
                              q.balanceLabel,
                              q.totals.isEmpty ? '—' : _values(q.totals),
                            ),
                            for (final e in q.balances.entries)
                              item(
                                e.key.label,
                                e.value.isEmpty ? '未知' : _values(e.value),
                                account: e.key,
                              ),
                          ] else if (selected == ApplicationMetric.expiry) ...[
                            Text(
                              '未来 7 天 · ${_day(q.now)}至${_day(DateTime(q.now.year, q.now.month, q.now.day + 6))}',
                            ),
                            if (q.week.isEmpty) const Text('这个时段暂无已确认的到期批次。'),
                            for (final r in q.week) expiryItem(r),
                            if (q.future.length > q.week.length) ...[
                              const SizedBox(height: 10),
                              const Text('7 天后到期'),
                              for (final r in q.future.where(
                                (r) => !r.batch.at.isBefore(
                                  DateTime(
                                    q.now.year,
                                    q.now.month,
                                    q.now.day + 7,
                                  ),
                                ),
                              ))
                                expiryItem(r),
                            ],
                            if (missing.isNotEmpty)
                              Text(
                                '${missing.map((a) => a.label).join('、')}的到期明细待核对。',
                              ),
                          ] else ...[
                            Text(
                              '${_day(DateTime(q.now.year, q.now.month, q.now.day - 6))}至${_day(q.now)}到期的批次，按同批发放总量加权。',
                            ),
                            if (q.past.isEmpty) const Text('这 7 天没有到期记录。'),
                            for (final usage in q.past) ...[
                              const SizedBox(height: 8),
                              item(
                                '${usage.observed ? '观测利用率' : '到期批次利用率'} · ${usage.group.source.unit}',
                                quotaPercent(usage.ratio),
                              ),
                              Text(usage.coverage),
                              if (usage.observed)
                                const Text('尚无最终结算，按各批次到期前最后一次查询的余额计算。'),
                              if (usage.ratio != null) ...[
                                item(
                                  '同批发放',
                                  quotaAmount(
                                    usage.issued!,
                                    usage.group.source.unit,
                                  ),
                                ),
                                item(
                                  '同批累计消耗',
                                  quotaAmount(
                                    usage.issued! - usage.left,
                                    usage.group.source.unit,
                                  ),
                                ),
                              ],
                              if (usage.count > 0)
                                item(
                                  usage.observed ? '观测剩余' : '到期未用',
                                  quotaAmount(
                                    usage.left,
                                    usage.group.source.unit,
                                  ),
                                ),
                              for (final r in usage.group.rows)
                                item(
                                  '${r.account} · ${_day(r.batch.at)}',
                                  r.batch.unused != null
                                      ? '未用 ${quotaAmount(r.batch.unused!, r.batch.unit)}'
                                      : r.batch.remaining != null
                                      ? '到期前剩余 ${quotaAmount(r.batch.remaining!, r.batch.unit)}'
                                      : '未提供余量',
                                ),
                            ],
                          ],
                        ],
                      ),
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: WorkspaceAction('关闭', () => Navigator.pop(ctx)),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    ),
  );
}
