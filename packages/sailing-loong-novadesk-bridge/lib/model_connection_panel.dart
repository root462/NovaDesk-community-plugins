import 'workspace_visibility.dart';
import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show SelectableText;

import 'operation_channel.dart';
import 'model_connection.dart';
import 'plugin_accounts.dart';
import 'plugin_model_catalog.dart';
import 'model_workspace_view_model.dart';
import 'plugin_model_accounts.dart';
import 'plugin_application.dart';
import 'workspace_page.dart';
import 'workspace_rows.dart';
import 'workspace_controls.dart';

part 'workspace_connection.dart';

Future<void> showModelConnectionSheet(
  BuildContext context,
  ModelWorkspaceViewModel vm,
  ModelConnection connection,
) => showFSheet<void>(
  context: context,
  side: FLayout.rtl,
  mainAxisMaxRatio: 1,
  constraints: const BoxConstraints(maxWidth: 462),
  draggable: false,
  builder: (context) =>
      ModelConnectionWorkspace(vm: vm, connection: connection, sheet: true),
);

class WorkspaceConnectionPage extends StatefulWidget {
  const WorkspaceConnectionPage({
    super.key,
    required this.application,
    this.openModels,
    this.addAccount,
    this.reauthorize,
    this.openAccount,
    this.openAppModels,
  });
  final VoidCallback? openModels, addAccount;
  final ValueChanged<PluginAccount>? reauthorize, openAccount;
  final ValueChanged<String>? openAppModels;
  final PluginApplication application;
  @override
  State<WorkspaceConnectionPage> createState() => _ConnectionPageState();
}

class _ConnectionPageState extends State<WorkspaceConnectionPage> {
  late final vm = ModelWorkspaceViewModel(widget.application.models);
  @override
  void dispose() {
    vm.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => _ConnectionSteps(widget, vm);
}

class ModelConnectionWorkspace extends StatelessWidget {
  const ModelConnectionWorkspace({
    super.key,
    required this.vm,
    required this.connection,
    this.sheet = false,
  });
  final ModelWorkspaceViewModel vm;
  final ModelConnection connection;
  final bool sheet;
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([vm, vm.service, connection]),
    builder: (context, _) {
      final groups = <AccountPlan, List<PluginModelGrant>>{};
      for (final grant in vm.service.grants) {
        for (final plan in grant.account.plans) {
          (groups[plan] ??= []).add(grant);
        }
      }
      final statuses = connection.accountModelStatus;
      return DecoratedBox(
        decoration: BoxDecoration(
          color: context.theme.colors.background,
          border: sheet
              ? Border(left: BorderSide(color: context.theme.colors.border))
              : null,
        ),
        child: WorkspacePage(
          title: sheet ? '连接设置' : '客户端连接',
          action: sheet
              ? FButton.icon(
                  variant: FButtonVariant.ghost,
                  semanticsLabel: '关闭连接设置',
                  onPress: () => Navigator.pop(context),
                  child: const Icon(FLucideIcons.x),
                )
              : null,
          children: [
            FSwitch(
              value: vm.service.enabled,
              enabled: !vm.busy,
              leadingLabel: true,
              label: const Text('本机模型服务'),
              description: Text(vm.service.running ? '本机服务运行中' : '本机服务已关闭'),
              onChange: vm.enableService,
            ),
            if (vm.service.error != null) const Text('服务启动未完成，请检查本机端口。'),
            const SizedBox(height: 24),
            ModelConnectionPanel(connection: connection, enabled: !vm.busy),
            const SizedBox(height: 16),
            FAccordion(
              children: [
                FAccordionItem(
                  title: Text('应用与套餐（${groups.length}）'),
                  child: Column(
                    children: [
                      if (groups.isEmpty) const Text('暂无已登录应用。'),
                      for (final entry in groups.entries)
                        Builder(
                          builder: (context) {
                            final group = entry.value;
                            final enabled = group
                                .where((g) => g.enabled)
                                .length;
                            final editable = group.where(
                              (g) => g.enabled || !g.authorizationRequired,
                            );
                            final all =
                                editable.isNotEmpty &&
                                editable.every((g) => g.enabled);
                            return Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: FSwitch(
                                key: ValueKey(entry.key),
                                value: all,
                                enabled: editable.isNotEmpty && !vm.busy,
                                leadingLabel: true,
                                label: Text(
                                  '${modelSourceName(entry.key.provider)} · ${entry.key.name ?? '套餐待核实'}',
                                ),
                                description: Text(
                                  [
                                    if (entry.key.realm.isNotEmpty)
                                      entry.key.realm,
                                    '已开放 $enabled / ${group.length}',
                                    ...{
                                      for (final g in group)
                                        if (statuses[g.account.key]
                                            case final status?)
                                          status,
                                    },
                                  ].join(' · '),
                                ),
                                onChange: (v) => vm.authorizeRegistrations({
                                  for (final g in editable)
                                    if (g.enabled != v) g.account.registration,
                                }, v),
                              ),
                            );
                          },
                        ),
                    ],
                  ),
                ),
              ],
            ),
            if (vm.error case final error?) Text(error),
          ],
        ),
      );
    },
  );
}

class ModelConnectionPanel extends StatefulWidget {
  const ModelConnectionPanel({
    super.key,
    required this.connection,
    this.enabled = true,
  });
  final ModelConnection connection;
  final bool enabled;
  @override
  State<ModelConnectionPanel> createState() => _ModelConnectionPanelState();
}

class _ModelConnectionPanelState extends State<ModelConnectionPanel> {
  bool _guideUnavailable = false;
  bool _guideExpanded = false;
  Future<void> _guide() async {
    try {
      await filesChannel.invokeMethod<void>('openExternalHTTPS', {
        'url': 'https://github.com/SailingLoong/LoongPass/blob/main/docs/dsh-multi-agent.md',
      });
      if (mounted) setState(() => _guideUnavailable = false);
    } catch (_) {
      if (mounted) setState(() => _guideUnavailable = true);
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.connection,
    builder: (context, _) {
      final connection = widget.connection, result = connection.inspection;
      final count = connection.selectedAccounts;
      final titleStyle = context.theme.typography.body.sm.copyWith(
        fontWeight: FontWeight.w600,
      );
      final checked = connection.checkedAt;
      final saved = connection.savedAccounts;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('NovaDesk 授权记录', style: titleStyle),
          const SizedBox(height: 6),
          Text('已保存的所选账号：${saved ?? '未确认'} / $count'),
          Text(
            '最近检查：${checked?.toLocal().toString().substring(0, 19) ?? '尚未检查'}',
          ),
          const SizedBox(height: 6),
          Text('模型调用尚需在客户端验证。', style: context.theme.typography.body.xs),
          if (count == 0) const Text('请选择可用账号，再开启本机模型服务。'),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FButton(
                variant: FButtonVariant.primary,
                size: FButtonSizeVariant.sm,
                mainAxisSize: MainAxisSize.min,
                onPress: !widget.enabled
                    ? null
                    : connection.canConnect
                    ? connection.connect
                    : connection.canStartAndConnect
                    ? connection.startAndConnect
                    : null,
                prefix: const Icon(FLucideIcons.link),
                child: Text(
                  connection.models.running ? '连接 NovaDesk' : '开启服务并连接 NovaDesk',
                ),
              ),
              FButton(
                variant: FButtonVariant.outline,
                size: FButtonSizeVariant.sm,
                mainAxisSize: MainAxisSize.min,
                onPress: widget.enabled && !connection.busy
                    ? connection.check
                    : null,
                prefix: const Icon(FLucideIcons.circleCheck),
                child: Text(
                  connection.busy
                      ? '正在检查…'
                      : checked == null
                      ? '检查连接'
                      : '重新检查',
                ),
              ),
            ],
          ),
          if (connection.error != null) ...[
            const SizedBox(height: 10),
            Text(switch (connection.error!) {
              ModelConnectionFailure.notReady => '请先开启本机模型服务，并选择至少一个有效账号。',
              ModelConnectionFailure.saveFailed =>
                '授权保存未完成。请检查连接状态，确认 NovaDesk 可用后重试连接。',
              ModelConnectionFailure.changed => '账号或服务状态已变化，请重新检查。',
            }, style: TextStyle(color: context.theme.colors.error)),
          ],
          if (result != null) ...[
            const SizedBox(height: 10),
            if (!result.executableFound)
              const Text('未找到 NovaDesk 命令。请安装官方 NovaDesk，并确认命令可用。')
            else ...[
              Text(
                result.gatewayReady == true
                    ? 'NovaDesk 网关可达。'
                    : 'NovaDesk 网关不可达。请启动 NovaDesk，并检查其网关设置。',
              ),
              const SizedBox(height: 6),
              if (saved == null)
                const Text(
                  '授权记录未确认。请在 NovaDesk 检查 LoongPass 插件状态；必要时更新 NovaDesk 后重试。',
                )
              else if (saved != count)
                const Text('请重新连接 NovaDesk 同步授权。'),
            ],
          ],
          const SizedBox(height: 8),
          FAccordion(
            control: FAccordionControl.lifted(
              expanded: (_) => _guideExpanded,
              onChange: (_, value) => setState(() => _guideExpanded = value),
            ),
            children: [
              FAccordionItem(
                title: const Text('DeepSeek Harness · Agent Teams'),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      '1. 在 NovaDesk 的 Agents 页面选择 DeepSeek Harness，设置模型或路由分组。',
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      '2. 在 DSH 新建根会话，开启 Use Agent Teams。已有会话保留原来的模型和协作模式。',
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      '3. 先完成一次简单模型请求，再开始并行任务。Superagent 使用独立 profile，常驻任务还需配置监听来源和机器人身份。',
                    ),
                    const SizedBox(height: 12),
                    FButton(
                      variant: FButtonVariant.outline,
                      size: FButtonSizeVariant.sm,
                      mainAxisSize: MainAxisSize.min,
                      onPress: _guide,
                      prefix: const Icon(FLucideIcons.externalLink),
                      child: const Text('打开接入指南'),
                    ),
                    if (_guideUnavailable)
                      const Padding(
                        padding: EdgeInsets.only(top: 8),
                        child: SelectableText(
                          '浏览器未能打开。可访问 github.com/SailingLoong/LoongPass 的 docs/dsh-multi-agent.md。',
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ],
      );
    },
  );
}
