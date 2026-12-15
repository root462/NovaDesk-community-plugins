import 'workspace_visibility.dart';

import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'credit_amount.dart';
import 'novadesk_usage.dart';
import 'workspace_controls.dart';
import 'workspace_page.dart';
import 'workspace_rows.dart';
import 'desktop_theme.dart';

import 'usage_distribution_view_model.dart';

class WorkspaceDistribution extends StatefulWidget {
  const WorkspaceDistribution({
    super.key,
    this.usage,
    this.useModel,
    this.canUseModel,
    this.accountName,
    required this.openModel,
  });
  final NovaDeskUsage? usage;
  final ValueChanged<String> openModel;
  final String Function(String)? accountName;
  final ValueChanged<String>? useModel;
  final bool Function(String)? canUseModel;
  @override
  State<WorkspaceDistribution> createState() => WorkspaceDistributionState();
}

class WorkspaceDistributionState extends State<WorkspaceDistribution> {
  final _projection = UsageDistributionViewModel();
  int period = 0;
  UsageMeasure metric = UsageMeasure.calls;
  String? model, account;
  bool byAccount = false, showAll = false;
  DateTime? date;
  int? hour;
  void focusModel(String id) => setState(() {
    model = id;
    date = null;
    hour = null;
    showAll = false;
    account = null;
    byAccount = true;
  });

  void focusAccount(String id) => setState(() {
    account = id;
    model = null;
    date = null;
    hour = null;
    byAccount = false;
    showAll = false;
  });
  String nameOf(String id) =>
      id.isEmpty ? '账号未归因' : widget.accountName?.call(id) ?? id;
  void focusToday() => setState(() {
    period = 1;
    model = null;
    account = null;
    date = null;
    hour = null;
    byAccount = false;
    showAll = false;
  });
  @override
  Widget build(BuildContext context) {
    final owner = widget.usage;
    if (owner == null)
      return const WorkspacePage(
        title: '调用用量',
        children: [Text('本机 NovaDesk 账本暂不可用。')],
      );
    return WorkspaceBuilder(
      listenable: owner,
      builder: (context, _) {
        final snapshot = _projection.snapshot(
          owner,
          period: period,
          date: date,
          hour: hour,
          model: model,
          account: account,
          metric: metric,
          byAccount: byAccount,
        );
        final dates = snapshot.dates,
            days = snapshot.days,
            complete = snapshot.complete;
        final requests = snapshot.requests, ranked = snapshot.ranked;
        final groupAccount = byAccount,
            denominator = snapshot.total(metric),
            reconciled = snapshot.reconciled;
        String dayLabel(DateTime d) => d.toIso8601String().substring(5, 10);
        Widget select<T extends Object>(
          String title,
          T value,
          Map<String, T> items,
          ValueChanged<T> change,
        ) => SizedBox(
          width: 126,
          child: FSelect<T>(
            hint: title,
            items: items,
            size: FTextFieldSizeVariant.sm,
            control: FSelectControl.lifted(
              value: value,
              onChange: (v) {
                if (v != null) setState(() => change(v));
              },
            ),
          ),
        );
        void detail(LedgerCall c) => showFDialog<void>(
          context: context,
          builder: (ctx, style, animation) => FDialog(
            animation: animation,
            builder: (ctx, _) => SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('请求详情', style: ctx.theme.typography.display.md),
                  Text(
                    '${c.at.toLocal().toString().split('.').first} · ${c.client}',
                  ),
                  WorkspaceRow(
                    '请求指定',
                    subtitle: c.requested.isEmpty ? '未记录' : c.requested,
                  ),
                  WorkspaceRow(
                    '实际模型',
                    subtitle: c.model.isEmpty ? '模型未归因' : c.model,
                  ),
                  WorkspaceRow('承接账号', subtitle: nameOf(c.account)),
                  if (c.failureReason case final reason?)
                    WorkspaceRow('请求原因', subtitle: reason),
                  WorkspaceRow(
                    c.status,
                    subtitle: '输入 ${c.input} · 输出 ${c.output} tokens',
                  ),
                  WorkspaceRow(
                    '逐笔实扣',
                    subtitle: c.credits == null
                        ? '官方未提供'
                        : '${accountPoints(c.credits!)} 积分',
                  ),
                  WorkspaceAction('完成', () => Navigator.pop(ctx)),
                ],
              ),
            ),
          ),
        );
        return WorkspacePage(
          title: '调用用量',
          subtitle: '本机经 NovaDesk 路由到 LoongPass 的请求',
          action: select('时间范围', period, {'最近 7 天': 0, '今天': 1, '昨天': 2}, (v) {
            period = v;
            date = null;
            hour = null;
            showAll = false;
          }),
          children: [
            if (model != null || account != null || date != null)
              Wrap(
                spacing: 8,
                children: [
                  if (model != null)
                    WorkspaceAction(
                      '${model!.isEmpty ? '模型未归因' : model} ×',
                      () => setState(() {
                        model = null;
                        byAccount = false;
                        showAll = false;
                      }),
                    ),
                  if (account != null)
                    WorkspaceAction(
                      '${nameOf(account!)} ×',
                      () => setState(() {
                        account = null;
                        byAccount = model != null;
                        showAll = false;
                      }),
                    ),
                  if (date != null)
                    WorkspaceAction(
                      '${dayLabel(date!)}${hour == null ? '' : ' $hour 时'} ×',
                      () => setState(() {
                        date = null;
                        hour = null;
                        showAll = false;
                      }),
                    ),
                ],
              ),
            if (!complete)
              Text(
                '已读取 ${days.length}/${dates.length} 天。${dates.any(owner.unavailable) ? '账本未能完整更新。' : '正在读取账本…'}',
              ),
            if (complete && days.any((d) => !d.detailsComplete))
              const Text('部分时段只有汇总，明细未完整返回。'),
            if (complete && !reconciled) const Text('明细与期间汇总尚未对齐。'),
            WorkspaceFigures([
              for (final m in UsageMeasure.values)
                (m.label, _count(snapshot.total(m))),
              ('最终失败', _count(snapshot.failed)),
            ]),
            const SizedBox(height: 20),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              runSpacing: 5,
              children: [
                Text(
                  '调用分布',
                  style: context.theme.typography.display.sm.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                select(
                  '分布指标',
                  metric,
                  {for (final m in UsageMeasure.values) m.label: m},
                  (v) {
                    metric = v;
                    showAll = false;
                  },
                ),
              ],
            ),
            const SizedBox(height: 8),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 8,
              runSpacing: 5,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 5,
                  children: [
                    WorkspaceAction(
                      '按实际模型',
                      () => setState(() => byAccount = false),
                      primary: !groupAccount,
                    ),
                    WorkspaceAction(
                      '按承接账号',
                      () => setState(() => byAccount = true),
                      primary: groupAccount,
                    ),
                  ],
                ),
                Text(
                  '本范围共 ${_count(denominator)} ${metric == UsageMeasure.calls ? '次请求' : 'tokens'}',
                  style: context.theme.typography.body.xs,
                ),
              ],
            ),
            const SizedBox(height: 10),
            WorkspaceList([
              if (ranked.isEmpty)
                WorkspaceRow(complete ? '所选时段和条件下没有已记录请求。' : '尚无完整账本。'),
              for (final e in ranked)
                _DistributionRow(
                  groupAccount
                      ? nameOf(e.key)
                      : (e.key.isEmpty ? '模型未归因' : e.key),
                  e.value,
                  metric.unit,
                  reconciled && denominator > 0 ? e.value / denominator : null,
                  () => setState(() {
                    if (groupAccount) {
                      account = e.key;
                    } else {
                      model = e.key;
                    }
                    byAccount = !groupAccount;
                    showAll = false;
                  }),
                ),
            ]),
            FAccordion(
              children: [
                FAccordionItem(
                  title: Text(date == null ? '按日期查看调用' : '按小时查看调用'),
                  child: Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      if (date == null)
                        for (final d in days)
                          WorkspaceAction(
                            '${dayLabel(d.date)} · ${d.totals.calls} 次',
                            () => setState(() {
                              date = d.date;
                              hour = null;
                            }),
                          )
                      else
                        for (final h
                            in owner.day(date!)?.hours ?? const <UsageHour>[])
                          WorkspaceAction(
                            '${h.at.hour} 时 · ${h.totals.calls} 次',
                            () => setState(() => hour = h.at.hour),
                          ),
                    ],
                  ),
                ),
              ],
            ),
            if (model != null && model!.isNotEmpty)
              Wrap(
                spacing: 8,
                children: [
                  if (widget.canUseModel?.call(model!) == true)
                    WorkspaceAction(
                      '使用此模型',
                      () => widget.useModel!(model!),
                      primary: true,
                    ),
                  WorkspaceAction(
                    '查看此模型的来源账号',
                    () => widget.openModel(model!),
                    link: true,
                  ),
                ],
              ),
            WorkspaceSectionTitle(
              '对应请求',
              action: requests.length > 5
                  ? (showAll ? '收起' : '查看全部 ${requests.length} 笔')
                  : null,
              onAction: () => setState(() => showAll = !showAll),
            ),
            if (requests.isEmpty) const WorkspaceRow('没有可核实的逐笔记录。'),
          ],
          tailCount: showAll ? requests.length : requests.length.clamp(0, 5),
          tailBuilder: (context, index) {
            final c = requests[index];
            return DecoratedBox(
              decoration: BoxDecoration(
                border: Border(
                  bottom: BorderSide(color: context.theme.colors.border),
                ),
              ),
              child: WorkspaceRow(
                c.model.isEmpty ? '模型未归因' : c.model,
                marker: const WorkspaceMarker(FLucideIcons.history),
                subtitle:
                    '${c.at.toLocal().toString().substring(5, 16)} · ${nameOf(c.account)}',
                open: () => detail(c),
                end: Wrap(
                  spacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    WorkspacePill(c.status),
                    WorkspaceAction('请求详情', () => detail(c), link: true),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }
}

String _count(int n) =>
    n.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (m) => ',');

class _DistributionRow extends StatelessWidget {
  const _DistributionRow(
    this.name,
    this.value,
    this.unit,
    this.share,
    this.open,
  );
  final String name, unit;
  final int value;
  final double? share;
  final VoidCallback open;
  @override
  Widget build(BuildContext context) => Semantics(
    label: '$name 用量分布',
    button: true,
    child: FTappable(
      onPress: open,
      builder: (ctx, _, _) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 12),
        child: LayoutBuilder(
          builder: (ctx, b) {
            final text = Text(
              name,
              style: ctx.theme.typography.body.sm.copyWith(
                fontWeight: FontWeight.w600,
              ),
            );
            final percentage = share == null
                ? null
                : '${(share! * 100).toStringAsFixed(share! * 100 % 1 == 0 ? 0 : 1)}%';
            final values = Text(
              '${_count(value)} $unit${percentage == null ? '' : '       $percentage'}',
            );
            final bar = Container(
              height: 6,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: ctx.theme.colors.muted,
                borderRadius: BorderRadius.circular(8),
              ),
              child: Align(
                alignment: Alignment.centerLeft,
                child: FractionallySizedBox(
                  widthFactor: (share ?? 0).clamp(0, 1),
                  child: SizedBox.expand(
                    child: ColoredBox(color: ctx.desktopPalette.brand),
                  ),
                ),
              ),
            );
            return b.maxWidth < 330
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [text, values, if (share != null) bar],
                  )
                : Row(
                    children: [
                      Expanded(flex: 3, child: text),
                      Expanded(flex: 4, child: bar),
                      const SizedBox(width: 14),
                      values,
                    ],
                  );
          },
        ),
      ),
    ),
  );
}
