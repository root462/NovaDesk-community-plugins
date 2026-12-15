import 'workspace_visibility.dart';

import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show SelectableText;

import 'operation_channel.dart';

import 'account_workspace_registry.dart';
import 'account_table_entry.dart' show accountDate, accountTime;
import 'applications_view_model.dart';
import 'invitation_settings.dart';
import 'invitation_settings_panel.dart';
import 'managed_app.dart';
import 'model_access_controls.dart';
import 'plugin_model_service.dart';
import 'plugin_rewards.dart';
import 'reward_batch_action.dart';
import 'application_account_table.dart';
import 'application_quota_view.dart';
import 'codex_accounts.dart';
import 'desktop_theme.dart';
import 'plugin_accounts.dart';
import 'personal_plan_schedule.dart';
import 'ui_preferences.dart';
import 'workspace_controls.dart';
import 'workspace_page.dart';
import 'workspace_rows.dart';

part 'application_detail.dart';

enum ApplicationTab { accounts, models, settings }

typedef OpenApplication = void Function(ManagedApp app, ApplicationTab tab);

abstract class _ApplicationView extends StatefulWidget {
  const _ApplicationView({
    super.key,
    this.viewModel,
    this.rewards,
    this.models,
  });
  final ApplicationsViewModel? viewModel;
  final PluginRewards? rewards;
  final PluginModelService? models;
}

abstract class _ApplicationState<T extends _ApplicationView> extends State<T> {
  late ApplicationsViewModel vm;
  void _bind() {
    vm =
        widget.viewModel ??
        ApplicationsViewModel(widget.rewards, widget.models);
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(T oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.viewModel == widget.viewModel &&
        oldWidget.rewards == widget.rewards &&
        oldWidget.models == widget.models)
      return;
    if (oldWidget.viewModel == null) vm.dispose();
    _bind();
  }

  @override
  void dispose() {
    if (widget.viewModel == null) vm.dispose();
    super.dispose();
  }
}

class WorkspaceApplications extends _ApplicationView {
  const WorkspaceApplications({
    super.key,
    required this.registry,
    required this.open,
    required this.add,
    required this.addForApp,
    required this.openAccount,
    required this.allAccounts,
    super.rewards,
    super.models,
    super.viewModel,
  });
  final AccountWorkspaceRegistry registry;
  final OpenApplication open;
  final VoidCallback add, allAccounts;
  final ValueChanged<ManagedApp> addForApp;
  final ValueChanged<PluginAccount> openAccount;
  @override
  State<WorkspaceApplications> createState() => WorkspaceApplicationsState();
}

class WorkspaceApplicationsState
    extends _ApplicationState<WorkspaceApplications> {
  final _scroll = ScrollController();
  final _search = TextEditingController();
  final _query = ValueNotifier('');
  bool _savedOnly = false;

  // Explicit navigation opens the full directory. Back keeps the last view.
  void showAll() {
    if (_scroll.hasClients && _scroll.offset != 0) _scroll.jumpTo(0);
    _search.clear();
    _query.value = '';
    if (_savedOnly) setState(() => _savedOnly = false);
  }

  @override
  void dispose() {
    _scroll.dispose();
    _search.dispose();
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => WorkspaceBuilder(
    listenable: Listenable.merge([widget.registry, vm]),
    builder: (context, _) {
      final apps =
          UiPreferencesScope.maybeOf(context)?.appOrder ?? ManagedApp.values;
      final counts = {
        for (final app in apps)
          app: app == ManagedApp.codex || vm.owner == null
              ? widget.registry.entriesFor(app).length
              : vm[app].members.length,
      };
      final saved = apps.where((a) => counts[a]! > 0).toList();
      final canFilter = saved.isNotEmpty && saved.length < apps.length;
      return WorkspacePage(
        title: '应用',
        controller: _scroll,
        action: WorkspaceAction('添加账号', widget.add, primary: true),
        children: [
          _toolbar(canFilter ? saved.length : null),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (context, box) {
              final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
              final wide = box.maxWidth >= 735 * scale;
              final rows = {
                for (final app in apps)
                  app: _row(context, app, wide: wide, count: counts[app]!),
              };
              return ValueListenableBuilder(
                valueListenable: _query,
                builder: (ctx, q, _) {
                  final visible = vm.filter(
                    canFilter && _savedOnly ? saved : apps,
                    q,
                  );
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (visible.isEmpty)
                        const Text('没有找到匹配的应用。')
                      else if (wide)
                        _headings(ctx),
                      for (final app in apps)
                        Offstage(
                          offstage: !visible.contains(app),
                          child: rows[app],
                        ),
                    ],
                  );
                },
              );
            },
          ),
        ],
      );
    },
  );

  Widget _toolbar(int? savedCount) => LayoutBuilder(
    builder: (context, box) {
      final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
      final stacked = savedCount != null && box.maxWidth < 480 * scale;
      final search = WorkspaceSearchField(
        '搜索应用或地区',
        (v) => _query.value = v.trim().toLowerCase(),
        controller: _search,
      );
      final controls = Row(
        children: [
          if (!stacked) Expanded(flex: 2, child: search),
          if (savedCount != null) ...[
            if (!stacked) const SizedBox(width: 16),
            Expanded(
              child: FCheckbox(
                label: Text('仅看已添加（$savedCount）'),
                value: _savedOnly,
                onChange: (value) => setState(() => _savedOnly = value),
              ),
            ),
          ],
          WorkspaceAction('全部账号', widget.allAccounts, link: true),
        ],
      );
      return stacked
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [search, const SizedBox(height: 8), controls],
            )
          : controls;
    },
  );

  Widget _columns(Widget app, Widget counts, Widget metrics, Widget actions) =>
      Row(
        children: [
          Expanded(flex: 20, child: app),
          Expanded(flex: 12, child: counts),
          Expanded(flex: 46, child: metrics),
          Expanded(
            flex: 22,
            child: Align(alignment: Alignment.centerRight, child: actions),
          ),
        ],
      );

  Widget _headings(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
    decoration: BoxDecoration(
      color: context.theme.colors.muted,
      borderRadius: context.theme.style.borderRadius.sm,
    ),
    child: DefaultTextStyle(
      style: context.theme.typography.body.xs.copyWith(
        color: context.theme.colors.mutedForeground,
      ),
      child: _columns(
        const Text('应用 / 地区'),
        const Text('账号 / 模型'),
        Row(
          children: [
            for (final label in ApplicationMetrics.headings)
              Expanded(child: Text(label)),
          ],
        ),
        const Padding(padding: EdgeInsets.only(right: 5), child: Text('操作')),
      ),
    ),
  );

  Widget _row(
    BuildContext context,
    ManagedApp app, {
    required bool wide,
    required int count,
  }) {
    final snapshot = vm[app];
    final quota = snapshot.quota;
    final members = widget.registry.entriesFor(app);
    final colors = context.theme.colors;
    final body = context.theme.typography.body;
    final note = body.xs.copyWith(color: colors.mutedForeground);
    void accounts() => widget.open(app, ApplicationTab.accounts);
    Widget link(String key, VoidCallback onPress, Widget child) =>
        WorkspaceCell(
          key: ValueKey('application-$key-${app.name}'),
          onPress: onPress,
          child: child,
        );
    final title = link(
      'open',
      accounts,
      Row(
        children: [
          Image.asset(
            app.iconAsset,
            width: 32,
            height: 32,
            excludeFromSemantics: true,
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  app.navigationLabel,
                  style: body.sm.copyWith(
                    fontWeight: FontWeight.w600,
                    fontSize: 15,
                  ),
                ),
                Text(app.region, style: note),
              ],
            ),
          ),
        ],
      ),
    );
    final counts = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        link('accounts', accounts, Text('$count 个账号', style: body.sm)),
        if (app.nativeProviders.isNotEmpty && count > 0)
          link(
            'models',
            () => widget.open(app, ApplicationTab.models),
            Text(
              snapshot.modelsLabel,
              style: body.xs.copyWith(color: context.desktopPalette.brand),
            ),
          ),
      ],
    );

    final local = members.where((m) => m.highlightStatus).firstOrNull;
    final metrics = app == ManagedApp.codex && count > 0
        ? link(
            'login',
            accounts,
            Text(
              local == null
                  ? '仅管理官方账号'
                  : '本机登录记录 · ${local.label}${local.plan == null ? '' : ' · ${local.plan}'}',
              style: note,
            ),
          )
        : quota.show
        ? ApplicationMetrics(
            quota,
            (metric) => showApplicationQuota(
              context,
              metric,
              updates: vm,
              read: () => vm[app].quota,
              openAccount: widget.openAccount,
            ),
            overview: true,
            showLabels: !wide,
          )
        : Text(count == 0 ? '尚未添加账号' : '暂无额度记录', style: note);
    final actions = _actions(app, snapshot.candidates, empty: count == 0);
    return Container(
      key: ValueKey('application-row-${app.name}'),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: colors.border)),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
      child: wide
          ? _columns(title, counts, metrics, actions)
          : LayoutBuilder(
              builder: (context, box) {
                final small =
                    box.maxWidth <
                    440 * MediaQuery.textScalerOf(context).scale(14) / 14;
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(flex: 3, child: title),
                        Expanded(flex: 2, child: counts),
                        if (!small)
                          Flexible(
                            flex: 4,
                            child: Align(
                              alignment: Alignment.centerRight,
                              child: actions,
                            ),
                          ),
                      ],
                    ),
                    if (count > 0) ...[const SizedBox(height: 8), metrics],
                    if (small)
                      Align(alignment: Alignment.centerRight, child: actions),
                  ],
                );
              },
            ),
    );
  }

  Widget _actions(
    ManagedApp app,
    Set<AccountRegistration> scope, {
    required bool empty,
  }) {
    final members = widget.registry.entriesFor(app);
    final manual = members
        .where((e) => e.rewardAction?.label == '完成官方验证')
        .firstOrNull;
    final attention = members.where((e) => e.resolution != null).length;
    final clients = members
        .where(
          (e) =>
              e.onActivate != null &&
              e.activationEnabled &&
              !(app == ManagedApp.codex && e.highlightStatus),
        )
        .toList();
    Widget icon(
      String key,
      String label,
      IconData glyph,
      VoidCallback onPress,
    ) {
      final tip = '${app.navigationLabel} · ${app.region} · $label';
      return FTooltip(
        tipBuilder: (_, _) => Text(tip),
        child: Semantics(
          label: tip,
          child: FButton.icon(
            key: ValueKey('application-$key-${app.name}'),
            size: FButtonSizeVariant.sm,
            variant: FButtonVariant.ghost,
            onPress: onPress,
            child: Icon(glyph, size: 16),
          ),
        ),
      );
    }

    return Wrap(
      alignment: WrapAlignment.end,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (manual != null)
          WorkspaceAction(
            '完成官方验证',
            manual.rewardAction!.run,
            link: true,
            showRewardNotice: true,
          )
        else if (scope.isNotEmpty)
          RewardBatchAction(
            rewards: widget.rewards!,
            eligible: scope,
            label: '辅助签到',
            link: true,
          )
        else if (clients.isNotEmpty)
          WorkspaceAction(
            members.length == 1 ? '切换到此账号' : '选择客户端账号',
            members.length == 1
                ? clients.single.onActivate
                : () => widget.open(app, ApplicationTab.accounts),
            link: true,
          )
        else if (attention > 0)
          WorkspaceAction(
            '处理账号（$attention）',
            () => widget.open(app, ApplicationTab.accounts),
            link: true,
          )
        else if (empty)
          WorkspaceAction('添加首个账号', () => widget.addForApp(app), link: true)
        else
          icon(
            'add',
            '添加账号',
            FLucideIcons.userRoundPlus,
            () => widget.addForApp(app),
          ),
        icon(
          'settings',
          '应用设置',
          FLucideIcons.slidersHorizontal,
          () => widget.open(app, ApplicationTab.settings),
        ),
      ],
    );
  }
}

Future<void> _openModelGuide(BuildContext context, Uri uri) async {
  try {
    await filesChannel.invokeMethod<void>('openExternalHTTPS', {
      'url': uri.toString(),
    });
  } catch (_) {
    if (!context.mounted) return;
    await showFDialog<void>(
      context: context,
      builder: (context, style, animation) => FDialog(
        animation: animation,
        builder: (ctx, _) => Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('可复制此链接查看说明'),
              SelectableText(uri.toString()),
              WorkspaceAction('完成', () => Navigator.pop(ctx)),
            ],
          ),
        ),
      ),
    );
  }
}
