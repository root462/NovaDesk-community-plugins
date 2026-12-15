import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'account_table_entry.dart';
import 'workspace_controls.dart';

class ApplicationAccountSelection extends InheritedWidget {
  const ApplicationAccountSelection({
    super.key,
    required this.ids,
    required this.settings,
    required this.rewardAccounts,
    required super.child,
  });
  final Set<String>? ids;
  final bool settings;
  final Set<String>? rewardAccounts;
  static Set<String>? rewardsOf(BuildContext context) => context
      .dependOnInheritedWidgetOfExactType<ApplicationAccountSelection>()
      ?.rewardAccounts;
  static bool settingsOf(BuildContext context) =>
      context
          .dependOnInheritedWidgetOfExactType<ApplicationAccountSelection>()
          ?.settings ??
      false;
  static Set<String>? of(BuildContext context) => context
      .dependOnInheritedWidgetOfExactType<ApplicationAccountSelection>()
      ?.ids;
  @override
  bool updateShouldNotify(ApplicationAccountSelection oldWidget) =>
      oldWidget.ids != ids ||
      oldWidget.settings != settings ||
      oldWidget.rewardAccounts != rewardAccounts;
}

class ApplicationAccountTable extends StatelessWidget {
  const ApplicationAccountTable({
    super.key,
    required this.rows,
    required this.onOpen,
    required this.empty,
  });
  final List<AccountTableEntry> rows;
  final ValueChanged<String> onOpen;
  final String empty;
  Widget _person(BuildContext context, AccountTableEntry row) {
    final contacts = row.contactDetails;
    final name = contacts?.name;
    final parts = row.label.split(' · ');
    final label =
        name != null &&
            name.isNotEmpty &&
            (row.label == name || row.label.startsWith('$name · '))
        ? name
        : parts.first;
    final notes = row.label
        .split(' · ')
        .where((s) => s != label && s.isNotEmpty);
    return Semantics(
      button: true,
      child: FTappable(
        onPress: () => onOpen(row.id),
        builder: (ctx, _, _) => Row(
          children: [
            Container(
              width: 29,
              height: 29,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: ctx.theme.colors.muted,
                border: Border.all(color: ctx.theme.colors.border),
                borderRadius: ctx.theme.style.borderRadius.sm,
              ),
              child: ExcludeSemantics(
                child: Text(
                  label.isEmpty ? '·' : label.characters.first,
                  style: ctx.theme.typography.body.xs,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: ctx.theme.typography.body.sm.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  for (final n in notes)
                    Text(
                      n,
                      style: ctx.theme.typography.body.xs.copyWith(
                        color: ctx.theme.colors.mutedForeground,
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _action(AccountTableEntry row, Set<String>? eligible) {
    final resolve = row.resolution, reward = row.rewardAction;
    return Wrap(
      alignment: WrapAlignment.end,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (resolve != null)
          WorkspaceAction(
            resolve.label,
            resolve.run,
            link: true,
            showRewardNotice: reward?.label == resolve.label,
          )
        else if (reward?.run != null &&
            (eligible == null || eligible.contains(row.id)))
          WorkspaceAction(
            row.appId == 'zcode' && reward!.label == '辅助签到'
                ? '辅助领取'
                : reward!.label,
            reward.run,
            link: true,
            showRewardNotice: true,
          )
        else if (row.onActivate != null &&
            !(row.detailPlatform == 'Codex · 官方账号' && row.highlightStatus))
          WorkspaceAction(
            '切换',
            row.activationEnabled ? row.onActivate : null,
            link: true,
          )
        else
          Semantics(
            label: '查看账号详情',
            child: FButton.icon(
              variant: FButtonVariant.ghost,
              size: FButtonSizeVariant.sm,
              onPress: () => onOpen(row.id),
              child: const Icon(FLucideIcons.chevronRight, size: 15),
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty)
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 16),
        child: Text(empty),
      );
    final eligible = ApplicationAccountSelection.rewardsOf(context);
    final columns = rows.first.applicationFields.keys.toList();
    final small = context.theme.typography.body.xs.copyWith(
      color: context.theme.colors.mutedForeground,
    );
    Widget data(ApplicationField? field) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          field?.value ?? '未知',
          style: context.theme.typography.body.sm.copyWith(
            fontWeight: FontWeight.w600,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
        if (field?.note case final note? when note.isNotEmpty)
          Text(note, style: small),
      ],
    );
    Widget wide(Widget lead, List<Widget> cells, Widget end) => Row(
      children: [
        Expanded(flex: columns.length < 3 ? 36 : 28, child: lead),
        for (final cell in cells)
          Expanded(
            flex: 20,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 5),
              child: cell,
            ),
          ),
        Expanded(
          flex: 16,
          child: Align(alignment: Alignment.centerRight, child: end),
        ),
      ],
    );
    return LayoutBuilder(
      builder: (ctx, box) {
        final scale = MediaQuery.textScalerOf(ctx).scale(14) / 14;
        final desktop = box.maxWidth >= 550 * scale;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (desktop)
              Container(
                decoration: BoxDecoration(
                  color: ctx.theme.colors.muted,
                  borderRadius: ctx.theme.style.borderRadius.sm,
                ),
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                child: wide(Text('账号', style: small), [
                  for (final col in columns) Text(col, style: small),
                ], const SizedBox.shrink()),
              ),
            for (final row in rows)
              Container(
                key: ValueKey('account-${row.id}'),
                padding: const EdgeInsets.symmetric(
                  horizontal: 5,
                  vertical: 12,
                ),
                decoration: BoxDecoration(
                  border: Border(
                    bottom: BorderSide(color: ctx.theme.colors.border),
                  ),
                ),
                child: desktop
                    ? wide(_person(ctx, row), [
                        for (final col in columns)
                          data(row.applicationFields[col]),
                      ], _action(row, eligible))
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(child: _person(ctx, row)),
                              Flexible(
                                child: Align(
                                  alignment: Alignment.centerRight,
                                  child: _action(row, eligible),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 7),
                          Wrap(
                            runSpacing: 5,
                            spacing: 8,
                            children: [
                              for (final col in columns)
                                SizedBox(
                                  width: box.maxWidth < 220 * scale
                                      ? box.maxWidth - 10
                                      : (box.maxWidth - 18) / 2,
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(col, style: small),
                                      data(row.applicationFields[col]),
                                    ],
                                  ),
                                ),
                            ],
                          ),
                        ],
                      ),
              ),
          ],
        );
      },
    );
  }
}
