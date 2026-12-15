import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'desktop_theme.dart';
import 'reward_notice.dart';

class WorkspaceAction extends StatelessWidget {
  const WorkspaceAction(
    this.label,
    this.onPress, {
    super.key,
    this.primary = false,
    this.link = false,
    this.showRewardNotice = false,
  });
  final String label;
  final VoidCallback? onPress;
  final bool primary, link, showRewardNotice;
  @override
  Widget build(BuildContext context) {
    final linkColor = link && onPress != null
        ? context.desktopPalette.brand
        : null;
    Widget button(Widget? notice) => FButton(
      size: FButtonSizeVariant.sm,
      mainAxisSize: MainAxisSize.min,
      variant: primary
          ? FButtonVariant.primary
          : link
          ? FButtonVariant.ghost
          : FButtonVariant.outline,
      onPress: onPress,
      suffix: notice != null && linkColor != null
          ? IconTheme.merge(
              data: IconThemeData(color: linkColor),
              child: notice,
            )
          : notice,
      child: Flexible(
        child: Text(
          label,
          style: linkColor == null ? null : TextStyle(color: linkColor),
        ),
      ),
    );
    return showRewardNotice ? RewardNotice(builder: button) : button(null);
  }
}

/// A table cell that opens an existing detail view.
class WorkspaceCell extends StatelessWidget {
  const WorkspaceCell({
    super.key,
    required this.onPress,
    required this.child,
    this.label,
  });
  final VoidCallback onPress;
  final Widget child;
  final String? label;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: label,
    child: FTappable(
      onPress: onPress,
      builder: (ctx, states, _) => Container(
        alignment: Alignment.centerLeft,
        constraints: const BoxConstraints(minHeight: 24),
        decoration: BoxDecoration(
          color:
              states.contains(WidgetState.hovered) ||
                  states.contains(WidgetState.focused)
              ? ctx.theme.colors.muted
              : null,
          borderRadius: ctx.theme.style.borderRadius.sm,
        ),
        child: child,
      ),
    ),
  );
}

/// Section tabs stay attached to their own page and wrap in a narrow pane.
class WorkspaceTabs extends StatelessWidget {
  const WorkspaceTabs(
    this.labels,
    this.selected,
    this.onSelect, {
    super.key,
    this.itemKeys,
  });
  final List<String> labels;
  final List<Key>? itemKeys;
  final int selected;
  final ValueChanged<int> onSelect;
  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: 16),
    decoration: BoxDecoration(
      border: Border(bottom: BorderSide(color: context.theme.colors.border)),
    ),
    child: Wrap(
      spacing: 8,
      children: [
        for (var i = 0; i < labels.length; i++)
          DecoratedBox(
            decoration: BoxDecoration(
              border: Border(
                bottom: BorderSide(
                  width: 2,
                  color: selected == i
                      ? context.desktopPalette.brand
                      : const Color(0x00000000),
                ),
              ),
            ),
            child: Semantics(
              selected: i == selected,
              child: FButton(
                key: itemKeys?[i],
                variant: FButtonVariant.ghost,
                size: FButtonSizeVariant.sm,
                mainAxisSize: MainAxisSize.min,
                onPress: () => onSelect(i),
                child: Text(
                  labels[i],
                  style: context.theme.typography.body.sm.copyWith(
                    color: i == selected
                        ? context.desktopPalette.brand
                        : context.theme.colors.mutedForeground,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

class WorkspaceSearchField extends StatelessWidget {
  const WorkspaceSearchField(
    this.hint,
    this.onChange, {
    super.key,
    this.autofocus = false,
    this.controller,
  });
  final String hint;
  final bool autofocus;
  final ValueChanged<String> onChange;
  final TextEditingController? controller;
  @override
  Widget build(BuildContext context) => Align(
    widthFactor: 1,
    alignment: Alignment.centerLeft,
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 340),
      child: FTextField(
        autofocus: autofocus,
        hint: hint,
        size: FTextFieldSizeVariant.sm,
        prefixBuilder: (_, _, _) => const Icon(FLucideIcons.search, size: 16),
        control: FTextFieldControl.managed(
          controller: controller,
          onChange: (v) => onChange(v.text),
        ),
      ),
    ),
  );
}

class WorkspaceGroup extends StatelessWidget {
  const WorkspaceGroup({
    super.key,
    required this.children,
    this.highlight = false,
  });
  final List<Widget> children;
  final bool highlight;
  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: 14),
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: highlight
          ? context.desktopPalette.selected
          : context.theme.colors.background,
      border: Border.all(color: context.theme.colors.border),
      borderRadius: BorderRadius.circular(10),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    ),
  );
}

class WorkspaceSplit extends StatelessWidget {
  const WorkspaceSplit(this.first, this.second, {super.key});
  final Widget first, second;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => box.maxWidth < 650
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [first, second],
          )
        : Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(flex: 115, child: first),
              const SizedBox(width: 14),
              Expanded(flex: 100, child: second),
            ],
          ),
  );
}

Future<bool> confirmWorkspaceChange(
  BuildContext context,
  String title,
  String impact,
  String action,
) async =>
    await showFDialog<bool>(
      context: context,
      builder: (context, style, animation) => FDialog(
        animation: animation,
        builder: (ctx, style) => Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: ctx.theme.typography.display.sm),
              const SizedBox(height: 10),
              Text(impact),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  WorkspaceAction('取消', () => Navigator.pop(ctx, false)),
                  WorkspaceAction(
                    action,
                    () => Navigator.pop(ctx, true),
                    primary: true,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    ) ==
    true;
