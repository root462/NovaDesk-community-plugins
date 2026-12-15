part of 'workspace_accounts.dart';

class WorkspaceOverviewPage extends StatefulWidget {
  const WorkspaceOverviewPage({
    super.key,
    required this.registry,
    required this.onOpenApp,
    this.rewards,
    this.onOpenRewards,
    this.onManageApp,
    this.openAccounts,
    this.openCredits,
    this.openUsage,
    this.openModel,
    this.useModel,
    this.serviceStatus,
    this.usage,
  });
  final AccountWorkspaceRegistry registry;

  /// Starts the chosen platform's add-account flow from the first-run prompt.
  final ValueChanged<ManagedApp> onOpenApp;
  final ValueChanged<ManagedApp>? onManageApp;
  final VoidCallback? onOpenRewards, openAccounts, openCredits, openUsage;
  final ValueChanged<String>? openModel, useModel;
  final PluginRewards? rewards;
  final Widget? serviceStatus;
  final NovaDeskUsage? usage;
  @override
  State<WorkspaceOverviewPage> createState() => _WorkspaceOverviewPageState();
}

class _WorkspaceOverviewPageState extends State<WorkspaceOverviewPage> {
  bool allTasks = false;
  @override
  Widget build(BuildContext context) => WorkspaceBuilder(
    listenable: Listenable.merge([
      widget.registry,
      UiPreferencesScope.maybeOf(context)?.recentChanges,
    ]),
    builder: (context, _) {
      final registry = widget.registry;
      final accounts = registry.accounts;
      final usage = widget.usage;
      final prefs = UiPreferencesScope.maybeOf(context);
      final resume = registry.view.byId[prefs?.recentAccount];
      final lastModel = prefs?.recentModel;
      final rewards = widget.rewards;
      final now = DateTime.now();
      void details(WorkspaceAccount item, {AccountExpiryBatch? batch}) =>
          showAccountDetails(
            context,
            listenable: registry,
            read: () => registry.entries
                .where((e) => e.id == item.entry.id)
                .firstOrNull,
            app: item.app,
            batch: batch,
          );
      final tasks = registry.view.attention;
      final expiry = registry.view.upcoming(now);
      return WorkspacePage(
        title: '首页',
        subtitle:
            '${now.month} 月 ${now.day} 日 · 星期${'一二三四五六日'[now.weekday - 1]}',
        action: _AddAccount(onSelected: widget.onOpenApp),
        children: [
          if (widget.serviceStatus != null) widget.serviceStatus!,
          if (rewards != null)
            RewardBanner(rewards: rewards)
          else
            const WorkspaceGroup(
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: WorkspaceAction(
                    '一键辅助签到（0）',
                    null,
                    primary: true,
                    showRewardNotice: true,
                  ),
                ),
              ],
            ),
          WorkspaceSplit(
            WorkspaceGroup(
              highlight: true,
              children: [
                Row(
                  children: [
                    Icon(
                      FLucideIcons.history,
                      size: 15,
                      color: context.desktopPalette.brand,
                    ),
                    const SizedBox(width: 7),
                    Text(
                      accounts.isEmpty ? '首次使用' : '继续使用',
                      style: context.theme.typography.body.xs.copyWith(
                        color: context.desktopPalette.brand,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Align(
                  alignment: Alignment.centerLeft,
                  child: resume == null
                      ? WorkspaceMarker(
                          lastModel == null
                              ? FLucideIcons.folderOpen
                              : FLucideIcons.layers,
                        )
                      : Image.asset(
                          resume.app.iconAsset,
                          width: 40,
                          height: 40,
                        ),
                ),
                const SizedBox(height: 10),
                Text(
                  lastModel ??
                      resume?.app.label ??
                      (accounts.isEmpty ? '添加第一个账号' : '我的账号'),
                  style: context.theme.typography.display.lg.copyWith(
                    fontSize: 24,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                if (resume != null)
                  Text('${resume.entry.label} · ${resume.app.region}')
                else if (accounts.isEmpty)
                  const Text('选择你正在使用的应用，在官方页面完成登录。'),
                const SizedBox(height: 14),
                Wrap(
                  spacing: 6,
                  children: [
                    if (lastModel != null) ...[
                      WorkspaceAction(
                        '使用这个模型',
                        () => (widget.useModel ?? widget.openModel)?.call(
                          lastModel,
                        ),
                        primary: true,
                      ),
                      WorkspaceAction(
                        '查看来源账号',
                        () => widget.openModel?.call(lastModel),
                        link: true,
                      ),
                    ] else if (resume != null) ...[
                      if (resume.entry.onActivate != null)
                        WorkspaceAction(
                          '打开 ${resume.app.label}',
                          resume.entry.activationEnabled
                              ? resume.entry.onActivate
                              : null,
                          primary: true,
                        ),
                      WorkspaceAction(
                        '账号详情',
                        () => details(resume),
                        primary: resume.entry.onActivate == null,
                        link: resume.entry.onActivate != null,
                      ),
                    ] else if (accounts.isEmpty)
                      WorkspaceAction('选择应用', () async {
                        final app = await chooseAccountApp(context);
                        if (app != null && mounted) widget.onOpenApp(app);
                      }, primary: true)
                    else
                      WorkspaceAction(
                        '查看已保存账号',
                        widget.openAccounts,
                        primary: true,
                      ),
                  ],
                ),
              ],
            ),
            WorkspaceList(title: '今天可处理', [
              if (tasks.isEmpty) const WorkspaceRow('今天没有待处理事项。'),
              for (final a in allTasks ? tasks : tasks.take(3))
                WorkspaceRow(
                  a.entry.statusLabel ?? a.entry.status,
                  key: ValueKey('home-task-${a.entry.id}'),
                  subtitle: '${a.entry.label} · ${a.app.navigationLabel}',
                  open: () => details(a),
                  marker: const WorkspaceMarker(FLucideIcons.userRound),
                  end: a.entry.resolution != null
                      ? WorkspaceAction(
                          a.entry.resolution!.label,
                          a.entry.resolution!.run,
                          showRewardNotice:
                              a.entry.rewardAction?.label ==
                              a.entry.resolution!.label,
                        )
                      : a.entry.rewardAction != null
                      ? WorkspaceAction(
                          a.entry.rewardAction!.label,
                          a.entry.rewardAction!.run,
                          showRewardNotice: true,
                        )
                      : WorkspaceAction('查看账号', () => details(a)),
                ),
              if (tasks.length > 3)
                Align(
                  alignment: Alignment.centerRight,
                  child: WorkspaceAction(
                    allTasks ? '收起' : '查看全部 ${tasks.length} 个账号',
                    () => setState(() => allTasks = !allTasks),
                    key: const Key('overview-all-attention'),
                    link: true,
                  ),
                ),
            ]),
          ),
          WorkspaceSplit(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                WorkspaceSectionTitle(
                  '即将到期',
                  action: '额度与到期',
                  onAction: widget.openCredits,
                ),
                WorkspaceList([
                  if (expiry.isEmpty) const WorkspaceRow('没有已知的到期批次。'),
                  for (final batch in expiry)
                    WorkspaceRow(
                      '${accountDate(batch.at).substring(5)} 到期 · ${batch.amount ?? '余量未知'}',
                      subtitle: batch.account.entry.label,
                      marker: const WorkspaceMarker(FLucideIcons.calendarDays),
                      end: WorkspaceAction(
                        '查看批次',
                        () => details(
                          batch.account,
                          batch: (at: batch.at, amount: batch.amount),
                        ),
                        link: true,
                      ),
                    ),
                ]),
              ],
            ),
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                WorkspaceSectionTitle(
                  '今日调用',
                  action: '查看用量',
                  onAction: widget.openUsage,
                ),
                if (usage != null)
                  WorkspaceBuilder(
                    listenable: usage,
                    builder: (ctx, _) {
                      final today = usage.day(usage.today);
                      return WorkspaceList([
                        WorkspaceRow(
                          today == null
                              ? (usage.unavailable(usage.today)
                                    ? '账本暂不可用'
                                    : '正在读取账本…')
                              : '${today.totals.calls} 次请求',
                          subtitle: '本机经 NovaDesk · 已记录的调用',
                          open: widget.openUsage,
                          marker: const WorkspaceMarker(FLucideIcons.activity),
                        ),
                      ]);
                    },
                  )
                else
                  const WorkspaceList([WorkspaceRow('账本暂不可用')]),
              ],
            ),
          ),
        ],
      );
    },
  );
}

class WorkspaceCreditsPage extends StatelessWidget {
  const WorkspaceCreditsPage({
    super.key,
    required this.registry,
    this.usage,
    this.onAllAccounts,
    this.accounts,
  });
  final AccountWorkspaceRegistry registry;
  final NovaDeskUsage? usage;
  final PluginAccounts? accounts;
  final VoidCallback? onAllAccounts;
  @override
  Widget build(BuildContext context) => WorkspaceBuilder(
    listenable: registry,
    builder: (context, _) => WorkspacePage(
      title: '额度与到期',
      action: onAllAccounts == null
          ? null
          : WorkspaceAction('所有账号', onAllAccounts),
      children: [
        _ExpiryCalendar(
          registry: registry,
          onTimeline: usage == null || accounts == null
              ? null
              : (day) => openCreditTimeline(
                  context,
                  usage!,
                  accounts!,
                  day: day,
                  registry: registry,
                ),
        ),
      ],
    ),
  );
}
