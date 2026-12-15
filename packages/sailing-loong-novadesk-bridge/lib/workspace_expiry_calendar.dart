part of 'workspace_accounts.dart';

class _ExpiryCalendar extends StatefulWidget {
  const _ExpiryCalendar({required this.registry, this.onTimeline});
  final ValueChanged<DateTime>? onTimeline;
  final AccountWorkspaceRegistry registry;
  @override
  State<_ExpiryCalendar> createState() => _ExpiryCalendarState();
}

class _ExpiryCalendarState extends State<_ExpiryCalendar> {
  DateTime? selection;
  ManagedApp? app;
  String query = '';
  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final today = usageDate(now);
    final rows = widget.registry.view.expiry(now, app: app, query: query);
    final days = rows.map((r) => usageDate(r.at)).toSet();
    final chosen = days.contains(selection) ? selection : null;
    final visible = rows.where(
      (r) => chosen == null || usageDate(r.at) == chosen,
    );
    String dateLabel(DateTime d) =>
        '${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          spacing: 8,
          runSpacing: 8,
          children: [
            WorkspaceSearchField(
              '搜索账号、套餐或应用',
              (q) => setState(() => query = q.trim().toLowerCase()),
            ),
            SizedBox(
              width: 190,
              child: FSelect<String>(
                items: {
                  '全部应用与地区': 'all',
                  for (final a in widget.registry.view.apps)
                    '${a.navigationLabel} · ${a.region}': a.name,
                },
                control: FSelectControl.lifted(
                  value: app?.name ?? 'all',
                  onChange: (v) => setState(
                    () => app = ManagedApp.values
                        .where((a) => a.name == v)
                        .firstOrNull,
                  ),
                ),
                size: FTextFieldSizeVariant.sm,
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 6,
          runSpacing: 5,
          children: [
            WorkspaceAction(
              '全部日期',
              () => setState(() => selection = null),
              primary: chosen == null,
            ),
            for (final day in days)
              WorkspaceAction(
                dateLabel(day),
                () => setState(() => selection = day),
                key: ValueKey(
                  'expiry-day-${DateTime.utc(day.year, day.month, day.day).difference(DateTime.utc(today.year, today.month, today.day)).inDays}',
                ),
                primary: chosen == day,
              ),
          ],
        ),
        const SizedBox(height: 14),
        WorkspaceList([
          for (final r in visible)
            Builder(
              builder: (ctx) {
                final entry = r.account.entry;
                final batch = (at: r.at, amount: r.amount);
                void open() => showAccountDetails(
                  ctx,
                  listenable: widget.registry,
                  app: r.account.app,
                  read: () => widget.registry.entries
                      .where((e) => e.id == entry.id)
                      .firstOrNull,
                  batch: batch,
                );
                return WorkspaceRow(
                  '${dateLabel(r.at)} 到期 · ${r.amount ?? '额度未知'}',
                  marker: Image.asset(
                    r.account.app.iconAsset,
                    width: 27,
                    height: 27,
                  ),
                  subtitle:
                      '${entry.label} · ${r.account.app.navigationLabel} · ${r.account.app.region}${r.dateOnly ? ' · 仅知日期' : ''}',
                  open: open,
                  openKey: ValueKey(('expiry-batch', entry.id, r.at, r.amount)),
                  end:
                      entry.expiryModelActions[batch] ??
                      WorkspaceAction(
                        entry.expiryModels[batch]?.isNotEmpty == true
                            ? '查看可用模型'
                            : '查看批次',
                        open,
                      ),
                );
              },
            ),
          if (visible.isEmpty) const WorkspaceRow('这个范围没有已知到期批次。'),
        ]),
        if (widget.onTimeline != null)
          Align(
            alignment: Alignment.centerRight,
            child: WorkspaceAction(
              '查看时间图',
              () => widget.onTimeline!(chosen ?? today),
              link: true,
            ),
          ),
      ],
    );
  }
}
