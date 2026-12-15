part of 'model_connection_panel.dart';

class _ConnectionSteps extends StatelessWidget {
  const _ConnectionSteps(this.page, this.vm);
  final WorkspaceConnectionPage page;
  final ModelWorkspaceViewModel vm;

  Future<void> _test(BuildContext context) async {
    final connection = page.application.connection;
    final sources = [
      for (final m in vm.service.catalog.where((m) => m.published))
        for (final key
            in m.bindings
                .where((b) => b.available && b.supportsChat)
                .map((b) => b.account.key)
                .toSet())
          (
            model: m,
            account: m.bindings.firstWhere((b) => b.account.key == key).account,
          ),
    ];
    if (sources.isEmpty) return;
    var selected = sources.first;
    final confirmed = await showFDialog<bool>(
      context: context,
      builder: (ctx, style, animation) => FDialog(
        animation: animation,
        builder: (ctx, _) => StatefulBuilder(
          builder: (ctx, update) => SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('测试一次调用', style: ctx.theme.typography.display.md),
                const SizedBox(height: 8),
                const Text(
                  'Claude Code 会通过 NovaDesk 向所选来源发送一条测试消息。可能消耗该账号的额度，重试按 NovaDesk 的恢复设置执行。',
                ),
                const SizedBox(height: 12),
                FSelect<int>.rich(
                  label: const Text('模型与账号'),
                  format: (i) =>
                      '${sources[i].model.name} · ${sources[i].account.label}',
                  children: [
                    for (final (i, s) in sources.indexed)
                      FSelectItem(
                        value: i,
                        title: Text('${s.model.name} · ${s.account.label}'),
                      ),
                  ],
                  control: FSelectControl.lifted(
                    value: sources.indexOf(selected),
                    onChange: (v) {
                      if (v != null) update(() => selected = sources[v]);
                    },
                  ),
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  children: [
                    WorkspaceAction('取消', () => Navigator.pop(ctx, false)),
                    WorkspaceAction(
                      '发送测试请求',
                      () => Navigator.pop(ctx, true),
                      primary: true,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (confirmed == true && context.mounted)
      await connection.testClaude(
        selected.model.id,
        selected.account.registration,
      );
  }

  Widget _sourceAction(PluginModelBinding binding) {
    final account = binding.account;
    if (binding.grant.authorizationRequired && page.reauthorize != null) {
      return WorkspaceAction('重新授权', () => page.reauthorize!(account));
    }
    if (!binding.appAllowsModel && page.openAppModels != null) {
      return WorkspaceAction(
        '管理开放模型',
        () => page.openAppModels!(account.provider),
      );
    }
    if (page.openAccount != null) {
      return WorkspaceAction('查看账号', () => page.openAccount!(account));
    }
    return WorkspaceAction('查看来源', page.openModels);
  }

  @override
  Widget build(BuildContext context) {
    final app = page.application, connection = app.connection;
    return WorkspaceBuilder(
      listenable: Listenable.merge([vm, vm.service, connection, app.usage]),
      builder: (ctx, _) {
        final catalog = vm.service.catalog;
        final source = catalog.any(
          (m) => m.published && m.availableAccounts > 0,
        );
        final next = catalog
            .where((m) => m.official && m.published)
            .expand((m) => m.bindings.map((b) => (model: m, b: b)))
            .where(
              (s) =>
                  !s.b.grant.enabled ||
                  !s.b.appAllowsModel ||
                  s.b.grant.authorizationRequired ||
                  !s.b.fundingAllowed,
            )
            .firstOrNull;
        final sync = connection.synced;
        final success = app.usage.lastClaudeSuccess;
        final checked = connection.inspection;
        final busy = connection.busy || vm.busy || connection.testing;
        Widget tail(String state, bool? good, [Widget? action]) => Wrap(
          spacing: 7,
          runSpacing: 3,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            WorkspacePill(state, good: good),
            ?action,
          ],
        );
        return WorkspacePage(
          title: '客户端连接',
          action: WorkspaceAction('查看模型', page.openModels),
          children: [
            WorkspaceList([
              WorkspaceRow(
                '本机模型服务',
                marker: const WorkspaceMarker(FLucideIcons.laptop),
                subtitle: vm.service.running ? '服务正在本机运行' : '启动后，客户端才能连接本机服务。',
                end: tail(
                  vm.service.running ? '运行中' : '已停止',
                  vm.service.running,
                  vm.service.running
                      ? null
                      : WorkspaceAction(
                          '启动本机服务',
                          busy ? null : () => vm.enableService(true),
                        ),
                ),
              ),
              WorkspaceRow(
                'NovaDesk',
                marker: const WorkspaceMarker(FLucideIcons.plug),
                subtitle: sync
                    ? '已同步所选账号与发布的模型。'
                    : !source && next != null
                    ? '${next.b.account.label} · ${next.model.name}'
                    : checked?.executableFound == false
                    ? '未找到 NovaDesk，请安装官方客户端。'
                    : !vm.service.running
                    ? '请先启动本机服务。'
                    : checked?.gatewayReady == false
                    ? '网关不可达，请检查 NovaDesk 是否运行。'
                    : !source
                    ? '等待可提供模型的账号。'
                    : '可以同步所选账号和模型。',
                end: tail(
                  sync
                      ? '已同步'
                      : connection.busy
                      ? '同步中'
                      : '未连接',
                  sync,
                  sync
                      ? null
                      : !source && next != null
                      ? _sourceAction(next.b)
                      : !source
                      ? WorkspaceAction(
                          catalog.isEmpty ? '添加账号' : '查看来源',
                          catalog.isEmpty ? page.addAccount : page.openModels,
                        )
                      : WorkspaceAction(
                          '连接 NovaDesk',
                          !connection.canConnect || busy
                              ? null
                              : connection.connect,
                        ),
                ),
              ),
              WorkspaceRow(
                'Claude Code',
                marker: const WorkspaceMarker(FLucideIcons.shieldCheck),
                subtitle: success == null
                    ? '最近 7 天尚无可核实的客户端成功记录。'
                    : '最近成功 · ${success.at.toLocal().toString().substring(0, 16)} · ${success.model}',
                end: tail(
                  success == null ? '待验证' : '曾验证成功',
                  success == null ? null : true,
                  sync &&
                          source &&
                          catalog.any(
                            (m) =>
                                m.published &&
                                m.bindings.any(
                                  (b) => b.available && b.supportsChat,
                                ),
                          )
                      ? WorkspaceAction(
                          connection.testing ? '测试中…' : '测试一次调用',
                          busy ? null : () => _test(ctx),
                        )
                      : null,
                ),
              ),
            ]),
            if (connection.testResult case final result?)
              Semantics(liveRegion: true, child: Text(result)),
            if (connection.error != null || vm.service.error != null)
              const Text('连接尚未完成，请检查本机服务与 NovaDesk 后重试。'),
            Align(
              alignment: Alignment.centerLeft,
              child: Wrap(
                spacing: 8,
                children: [
                  WorkspaceAction(
                    '检查连接',
                    busy ? null : connection.check,
                    link: true,
                  ),
                  WorkspaceAction(
                    '连接设置',
                    () => showModelConnectionSheet(ctx, vm, connection),
                    link: true,
                  ),
                ],
              ),
            ),
            const WorkspaceSectionTitle('其他客户端'),
            WorkspaceList([
              WorkspaceRow(
                'DeepSeek Harness · Agent Teams',
                marker: const WorkspaceMarker(FLucideIcons.network),
                subtitle: 'NovaDesk 模型选择与飞书接入说明',
                end: WorkspaceAction(
                  '接入指南',
                  () => showFDialog<void>(
                    context: ctx,
                    builder: (ctx, style, animation) => FDialog(
                      animation: animation,
                      builder: (ctx, _) => SingleChildScrollView(
                        padding: const EdgeInsets.all(20),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'DeepSeek Harness · Agent Teams',
                              style: ctx.theme.typography.display.sm,
                            ),
                            const SizedBox(height: 10),
                            const Text(
                              '在 NovaDesk 的 Agents 中选择 DeepSeek Harness，设置已发布的模型或分组。在 DSH 新建根会话并开启 Use Agent Teams。',
                            ),
                            const SizedBox(height: 8),
                            const SelectableText(
                              'https://github.com/SailingLoong/LoongPass/blob/main/docs/dsh-multi-agent.md',
                            ),
                            WorkspaceAction('完成', () => Navigator.pop(ctx)),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ]),
          ],
        );
      },
    );
  }
}
