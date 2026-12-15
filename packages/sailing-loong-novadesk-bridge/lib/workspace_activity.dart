part of 'workspace_accounts.dart';

class WorkspaceActivityPage extends StatefulWidget {
  const WorkspaceActivityPage({
    super.key,
    required this.registry,
    this.rewards,
    this.serviceStatus,
    this.onAdd,
  });
  final AccountWorkspaceRegistry registry;
  final PluginRewards? rewards;
  final ValueChanged<ManagedApp>? onAdd;
  final Widget? serviceStatus;
  @override
  State<WorkspaceActivityPage> createState() => WorkspaceActivityPageState();
}

enum _RewardView {
  accounts('本次可处理', '当前范围没有可批量处理的账号。'),
  all('全部账号及原因', '没有匹配的已保存账号。'),
  receipts('领取记录', '暂无已确认的领取记录。');

  const _RewardView(this.label, this.empty);
  final String label, empty;
}

class WorkspaceActivityPageState extends State<WorkspaceActivityPage> {
  var _view = _RewardView.accounts;
  final _search = TextEditingController();
  String query = '';
  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  ManagedApp? filter;
  void focusApp(ManagedApp app) => setState(() {
    filter = app;
    _search.clear();
    query = '';
    _view = _RewardView.all;
  });
  void showReceipts() => setState(() => _view = _RewardView.receipts);
  @override
  Widget build(BuildContext context) => WorkspaceBuilder(
    listenable: widget.registry,
    builder: (context, _) {
      final owner = widget.rewards;
      final q = query.trim().toLowerCase();
      final vm = widget.registry.view;
      final (:rows, :refs, :reasons, :actionable) = vm.activity(
        owner,
        filter,
        q,
        all: _view == _RewardView.all,
        receiptsOnly: _view == _RewardView.receipts,
      );
      final history = _view == _RewardView.receipts;
      final receipts = history ? vm.receipts(rows) : null;
      return WorkspacePage(
        title: '辅助签到',
        action: widget.onAdd == null
            ? null
            : _AddAccount(onSelected: widget.onAdd!),
        children: [
          WorkspaceTabs(
            [for (final view in _RewardView.values) view.label],
            _view.index,
            (i) => setState(() => _view = _RewardView.values[i]),
          ),
          if (owner != null && _view != _RewardView.receipts)
            RewardBanner(
              rewards: owner,
              scope: refs,
              scopeLabel: q.isNotEmpty
                  ? '当前筛选'
                  : filter?.navigationLabel ?? '全部应用',
            ),
          Wrap(
            spacing: 10,
            runSpacing: 8,
            children: [
              WorkspaceSearchField(
                _view == _RewardView.receipts ? '搜索领取记录' : '查找已保存账号',
                (v) => setState(() => query = v),
                controller: _search,
              ),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 230),
                child: FSelect<String>(
                  items: {
                    '全部应用': 'all',
                    for (final app in vm.apps)
                      '${app.label} · ${app.region}': app.name,
                  },
                  hint: '全部应用',
                  size: FTextFieldSizeVariant.sm,
                  control: FSelectControl.lifted(
                    value: filter?.name ?? 'all',
                    onChange: (v) => setState(
                      () => filter = ManagedApp.values
                          .where((a) => a.name == v)
                          .firstOrNull,
                    ),
                  ),
                ),
              ),
            ],
          ),
          if (widget.serviceStatus != null) widget.serviceStatus!,
          const SizedBox(height: 12),
          if (widget.serviceStatus == null && rows.isEmpty)
            _AccountEmpty(
              title: _view.empty,
              icon: Icon(
                history ? FLucideIcons.history : FLucideIcons.calendarCheck,
                size: 28,
              ),
            ),
          if (_view == _RewardView.accounts)
            Align(
              alignment: Alignment.centerLeft,
              child: WorkspaceAction(
                '查看全部账号及原因',
                () => setState(() => _view = _RewardView.all),
                link: true,
              ),
            ),
        ],
        tailCount: receipts?.length ?? rows.length,
        tailBuilder: (ctx, i) {
          if (receipts != null) {
            final row = receipts[i];
            return _AccountLine(
              row.account,
              widget.registry,
              status: row.receipt.display,
              receipt: true,
            );
          }
          final row = rows[i];
          return _AccountLine(
            row,
            widget.registry,
            status: reasons[row.entry.id],
            primaryReward: actionable.contains(row.entry.id),
            showResolution: true,
          );
        },
      );
    },
  );
}
