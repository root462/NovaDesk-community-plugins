import 'workspace_visibility.dart';
import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'account_details.dart';
import 'account_workspace_registry.dart';
import 'compact_accounts_table.dart';
import 'desktop_theme.dart';
import 'managed_app.dart';
import 'novadesk_usage.dart';
import 'workspace_usage.dart';
import 'plugin_rewards.dart';
import 'reward_banner.dart';
import 'plugin_accounts.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';
import 'ui_preferences.dart';
import 'workspace_expiry_week.dart';
import 'workspace_page.dart';

part 'workspace_overview.dart';
part 'workspace_expiry_calendar.dart';
part 'workspace_activity.dart';
part 'workspace_account_empty.dart';

class WorkspaceAccountsPage extends StatefulWidget {
  const WorkspaceAccountsPage({
    super.key,
    required this.registry,
    this.serviceStatus,
    this.onOpenApp,
  });
  final AccountWorkspaceRegistry registry;
  final Widget? serviceStatus;

  /// Starts the chosen platform's add-account flow after explicit selection.
  final ValueChanged<ManagedApp>? onOpenApp;
  @override
  State<WorkspaceAccountsPage> createState() => WorkspaceAccountsPageState();
}

class WorkspaceAccountsPageState extends State<WorkspaceAccountsPage> {
  final _table = GlobalKey<CompactAccountsTableState>();
  bool revealAccount(String id) =>
      _table.currentState?.revealAccount(id) ?? false;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.registry,
    builder: (context, _) {
      final entries = widget.registry.entries;
      return WorkspacePage(
        title: '全部账号',
        action: widget.onOpenApp == null
            ? null
            : _AddAccount(onSelected: widget.onOpenApp!),
        children: [
          if (widget.serviceStatus != null) widget.serviceStatus!,
          if (entries.isNotEmpty)
            CompactAccountsTable(
              key: _table,
              entries: entries,
              registry: widget.registry,
            )
          else if (widget.serviceStatus == null)
            const _AccountEmpty(
              title: '暂无已保存账号',
              description: '选择平台并添加账号，开始管理你的账号与额度。',
              icon: Icon(FLucideIcons.wallet, size: 28),
            ),
        ],
      );
    },
  );
}

class _AddAccount extends StatelessWidget {
  const _AddAccount({required this.onSelected});
  final ValueChanged<ManagedApp> onSelected;
  @override
  Widget build(BuildContext context) => FButton(
    size: FButtonSizeVariant.sm,
    mainAxisSize: MainAxisSize.min,
    prefix: const Icon(FLucideIcons.plus, size: 16),
    onPress: () async {
      final selected = await chooseAccountApp(context);
      if (selected != null && context.mounted) onSelected(selected);
    },
    child: const Text('添加账号'),
  );
}

Future<ManagedApp?> chooseAccountApp(BuildContext context) {
  final platforms =
      UiPreferencesScope.maybeOf(context)?.appOrder ?? ManagedApp.values;
  return showFDialog<ManagedApp>(
    context: context,
    builder: (context, style, animation) => FDialog(
      animation: animation,
      constraints: const BoxConstraints(maxWidth: 440),
      builder: (context, style) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('选择平台', style: style.titleTextStyle),
            const SizedBox(height: 12),
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  children: [
                    for (final app in platforms)
                      FItem(
                        prefix: Image.asset(
                          app.iconAsset,
                          width: 24,
                          height: 24,
                        ),
                        title: Text(app.label),
                        subtitle: Text(app.region),
                        onPress: () => Navigator.pop(context, app),
                      ),
                  ],
                ),
              ),
            ),
            FButton(
              variant: FButtonVariant.ghost,
              onPress: () => Navigator.pop(context),
              child: const Text('取消'),
            ),
          ],
        ),
      ),
    ),
  );
}

class _AccountLine extends StatelessWidget {
  const _AccountLine(
    this.account,
    this.registry, {
    this.status,
    this.receipt = false,
    this.showResolution = false,
    this.primaryReward = false,
  });
  final WorkspaceAccount account;
  final AccountWorkspaceRegistry registry;
  final String? status;
  final bool receipt, showResolution, primaryReward;

  @override
  Widget build(BuildContext context) {
    final entry = account.entry;
    final resolution = showResolution ? entry.resolution : null;
    final reward = primaryReward ? entry.rewardAction : null;
    final action = resolution != null
        ? WorkspaceAction(
            resolution.label,
            resolution.run,
            showRewardNotice: resolution.label == entry.rewardAction?.label,
          )
        : reward == null
        ? null
        : WorkspaceAction(reward.label, reward.run, showRewardNotice: true);
    void open() => showAccountDetails(
      context,
      listenable: registry,
      app: account.app,
      read: () => registry.entries.where((e) => e.id == entry.id).firstOrNull,
      section: receipt
          ? AccountDetailSection.receipt
          : AccountDetailSection.summary,
    );
    return WorkspaceRow(
      entry.label,
      open: open,
      marker: Image.asset(account.app.iconAsset, width: 27, height: 27),
      subtitle: '${account.app.navigationLabel} · ${account.app.region}',
      end: Wrap(
        spacing: 6,
        runSpacing: 4,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (receipt)
            Text(status ?? entry.latestClaim)
          else
            WorkspacePill(
              status ?? entry.statusLabel ?? entry.status,
              good: reward != null && !entry.needsAttention,
            ),
          if (action != null) action,
        ],
      ),
    );
  }
}
