import 'workspace_visibility.dart';

import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'plugin_accounts.dart';
import 'plugin_rewards.dart';
import 'reward_batch_action.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';

class RewardBanner extends StatefulWidget {
  const RewardBanner({
    super.key,
    required this.rewards,
    this.scope,
    this.scopeLabel = '全部应用',
  });
  final PluginRewards rewards;
  final Set<AccountRegistration>? scope;
  final String scopeLabel;
  @override
  State<RewardBanner> createState() => _RewardBannerState();
}

class _RewardBannerState extends State<RewardBanner> {
  Set<AccountRegistration>? selection;
  @override
  Widget build(BuildContext context) => WorkspaceBuilder(
    listenable: Listenable.merge([
      widget.rewards.accounts,
      widget.rewards.batch,
    ]),
    builder: (context, _) {
      final owner = widget.rewards;
      final scope = widget.scope;
      final all = scope == null ? owner.candidates : owner.candidatesFor(scope);
      final selected = selection == null
          ? all
          : all.where((a) => selection!.contains(a.registration)).toList();
      final controls = Wrap(
        spacing: 8,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          WorkspaceAction(
            '选择本次账号（${selected.length}）',
            all.isEmpty
                ? null
                : () async {
                    final draft = selected.map((a) => a.registration).toSet();
                    final picked = await showFDialog<Set<AccountRegistration>>(
                      context: context,
                      builder: (ctx, style, animation) => StatefulBuilder(
                        builder: (ctx, update) => FDialog(
                          animation: animation,
                          builder: (ctx, _) => Padding(
                            padding: const EdgeInsets.all(20),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Text(
                                  '选择本次账号',
                                  style: ctx.theme.typography.display.sm,
                                ),
                                Flexible(
                                  child: ListView(
                                    shrinkWrap: true,
                                    children: [
                                      for (final a in all)
                                        FCheckbox(
                                          label: Text(a.label),
                                          description: Text(a.realm),
                                          value: draft.contains(a.registration),
                                          onChange: (v) => update(() {
                                            if (v) {
                                              draft.add(a.registration);
                                            } else {
                                              draft.remove(a.registration);
                                            }
                                          }),
                                        ),
                                    ],
                                  ),
                                ),
                                Wrap(
                                  children: [
                                    WorkspaceAction(
                                      '取消',
                                      () => Navigator.pop(ctx),
                                    ),
                                    WorkspaceAction(
                                      '使用所选账号',
                                      () => Navigator.pop(ctx, draft),
                                      primary: true,
                                      showRewardNotice: true,
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    );
                    if (picked != null && mounted)
                      setState(() => selection = picked);
                  },
            link: true,
            showRewardNotice: true,
          ),
          RewardBatchAction(
            rewards: owner,
            eligible: selected.map((a) => a.registration).toSet(),
          ),
        ],
      );
      return Padding(
        padding: const EdgeInsets.only(bottom: 17),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DecoratedBox(
              decoration: BoxDecoration(
                color: context.theme.colors.muted,
                border: Border.all(color: context.theme.colors.border),
                borderRadius: BorderRadius.circular(9),
              ),
              child: LayoutBuilder(
                builder: (ctx, box) {
                  final identity = Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const WorkspaceMarker(FLucideIcons.calendarCheck),
                      const SizedBox(width: 10),
                      Flexible(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '辅助签到',
                              style: ctx.theme.typography.body.sm.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            Text(
                              selected.isEmpty
                                  ? '本次没有可处理的账号。'
                                  : '${widget.scopeLabel} · ${selected.map((a) => a.label).join('、')}',
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: ctx.theme.typography.body.xs,
                            ),
                          ],
                        ),
                      ),
                    ],
                  );
                  return Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 13,
                    ),
                    child: box.maxWidth >= 630
                        ? Row(
                            children: [
                              Expanded(child: identity),
                              controls,
                            ],
                          )
                        : Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              identity,
                              const SizedBox(height: 6),
                              controls,
                            ],
                          ),
                  );
                },
              ),
            ),
            RewardBatchStatus(rewards: owner, scope: widget.scope),
          ],
        ),
      );
    },
  );
}
