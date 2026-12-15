import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:flutter/services.dart';
import 'package:flutter/semantics.dart';

import 'managed_app.dart';
import 'desktop_theme.dart';

class AppNavigationItem extends StatefulWidget {
  const AppNavigationItem({
    super.key,
    required this.app,
    required this.index,
    required this.compact,
    required this.selected,
    required this.onPressed,
    required this.onMove,
    this.onHide,
    this.nested = false,
  });
  final ManagedApp app;
  final int index;
  final bool compact, selected, nested;
  final VoidCallback? onPressed;
  final ValueChanged<int> onMove;
  final VoidCallback? onHide;
  @override
  State<AppNavigationItem> createState() => AppNavigationItemState();
}

class AppNavigationItemState extends State<AppNavigationItem> {
  bool _hovered = false, _focused = false;
  @override
  Widget build(BuildContext context) {
    final app = widget.app;
    final actionsVisible = _hovered || _focused;
    Widget icon = widget.nested
        ? Image.asset(
            app.iconAsset,
            width: 16,
            height: 16,
            excludeFromSemantics: true,
          )
        : ManagedAppIcon(app: app);
    if (widget.onHide != null && !widget.compact && !widget.nested)
      icon = ReorderableDragStartListener(
        key: ValueKey('drag-${app.name}'),
        index: widget.index,
        child: MouseRegion(cursor: SystemMouseCursors.grab, child: icon),
      );
    else if (widget.compact)
      icon = ReorderableDelayedDragStartListener(
        key: ValueKey('drag-${app.name}'),
        index: widget.index,
        child: MouseRegion(cursor: SystemMouseCursors.grab, child: icon),
      );
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: MouseRegion(
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: CallbackShortcuts(
          bindings: {
            const SingleActivator(LogicalKeyboardKey.arrowUp, alt: true): () =>
                widget.onMove(-1),
            const SingleActivator(
              LogicalKeyboardKey.arrowDown,
              alt: true,
            ): () =>
                widget.onMove(1),
          },
          child: Focus(
            canRequestFocus: false,
            onFocusChange: (v) => setState(() => _focused = v),
            child: Semantics(
              key: ValueKey('selected-${app.name}'),
              selected: widget.selected,
              customSemanticsActions: {
                const CustomSemanticsAction(label: '向上移动应用'): () =>
                    widget.onMove(-1),
                const CustomSemanticsAction(label: '向下移动应用'): () =>
                    widget.onMove(1),
                if (widget.onHide != null)
                  const CustomSemanticsAction(label: '隐藏应用'): widget.onHide!,
              },
              child: Stack(
                children: [
                  SidebarNavigationButton(
                    key: ValueKey('app-${app.name}'),
                    label:
                        widget.nested &&
                            ManagedApp.values
                                    .where(
                                      (item) =>
                                          item.navigationLabel ==
                                          app.navigationLabel,
                                    )
                                    .length >
                                1
                        ? '${app.navigationLabel} · ${app.region}'
                        : app.navigationLabel,
                    tooltip: '${app.label} · ${app.region}',
                    icon: icon,
                    compact: widget.compact,
                    nested: widget.nested,
                    selected: widget.selected,
                    onPressed: widget.onPressed,
                    trailing: widget.compact || widget.onHide != null
                        ? null
                        : Opacity(
                            opacity: actionsVisible ? 1 : 0,
                            child: ReorderableDragStartListener(
                              key: ValueKey('drag-${app.name}'),
                              index: widget.index,
                              child: MouseRegion(
                                cursor: SystemMouseCursors.grab,
                                child: Semantics(
                                  label: '拖动排序 · Option + ↑ / ↓',
                                  child: Icon(
                                    FLucideIcons.gripVertical,
                                    size: 16,
                                  ),
                                ),
                              ),
                            ),
                          ),
                  ),
                  if (widget.nested && widget.onHide != null && actionsVisible)
                    Positioned(
                      right: 27,
                      top: 2,
                      child: ReorderableDragStartListener(
                        key: ValueKey('drag-${app.name}'),
                        index: widget.index,
                        child: MouseRegion(
                          cursor: SystemMouseCursors.grab,
                          child: ColoredBox(
                            color: context.theme.colors.muted,
                            child: const Padding(
                              padding: EdgeInsets.all(3),
                              child: Icon(FLucideIcons.gripVertical, size: 14),
                            ),
                          ),
                        ),
                      ),
                    ),
                  if (widget.onHide != null)
                    Positioned(
                      right: widget.compact ? 0 : 4,
                      top: widget.compact ? 0 : 6,
                      child: IgnorePointer(
                        ignoring: !actionsVisible,
                        child: Opacity(
                          opacity: actionsVisible ? 1 : 0,
                          child: FTooltip(
                            tipBuilder: (context, controller) =>
                                Text('隐藏 ${app.label}'),
                            child: SizedBox.square(
                              dimension: widget.compact ? 20 : 24,
                              child: FButton.icon(
                                key: ValueKey('hide-${app.name}'),
                                variant: FButtonVariant.ghost,
                                size: FButtonSizeVariant.sm,
                                style: const FButtonStyleDelta.delta(
                                  iconContentStyle:
                                      FButtonIconContentStyleDelta.delta(
                                        padding: EdgeInsetsGeometryDelta.value(
                                          EdgeInsets.all(4),
                                        ),
                                      ),
                                ),
                                semanticsLabel: '隐藏 ${app.label}',
                                onPress: widget.onHide,
                                child: const Icon(FLucideIcons.x, size: 12),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class ManagedAppIcon extends StatelessWidget {
  const ManagedAppIcon({super.key, required this.app});
  final ManagedApp app;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: SizedBox.square(
      dimension: 20,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Image.asset(
            app.iconAsset,
            width: 20,
            height: 20,
            fit: BoxFit.contain,
          ),
          if (app.regionCode == 'CN' || app.navigationLabel != app.label)
            Positioned(
              right: 0,
              bottom: 0,
              child: MediaQuery.withNoTextScaling(
                child: FBadge(
                  key: ValueKey('region-${app.name}'),
                  variant: FBadgeVariant.secondary,
                  style: const FBadgeStyleDelta.delta(
                    padding: EdgeInsetsGeometryDelta.value(
                      EdgeInsets.symmetric(horizontal: 2),
                    ),
                    labelTextStyle: TextStyleDelta.delta(
                      fontSize: 7,
                      height: 1.2,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  child: Text(app.regionCode),
                ),
              ),
            ),
        ],
      ),
    ),
  );
}

class SidebarNavigationButton extends StatelessWidget {
  const SidebarNavigationButton({
    super.key,
    required this.label,
    required this.icon,
    required this.compact,
    required this.selected,
    required this.onPressed,
    this.trailing,
    this.tooltip,
    this.nested = false,
    this.maxLines = 1,
  });
  final String label;
  final Widget icon;
  final bool compact, selected, nested;
  final int maxLines;
  final VoidCallback? onPressed;
  final Widget? trailing;
  final String? tooltip;
  @override
  Widget build(BuildContext context) {
    final variant = selected ? FButtonVariant.secondary : FButtonVariant.ghost;
    final palette = context.desktopPalette;
    final selectedDecoration = selected
        ? FVariantsDelta<
            FTappableVariantConstraint,
            FTappableVariant,
            Decoration,
            DecorationDelta
          >.delta([.all(.boxDelta(color: palette.selected))])
        : null;
    final iconSlot = SizedBox.square(
      dimension: nested ? 16 : 22,
      child: Center(
        child: selected
            ? IconTheme.merge(
                data: IconThemeData(color: palette.selectedForeground),
                child: icon,
              )
            : IconTheme.merge(
                data: IconThemeData(
                  color: context.theme.colors.mutedForeground,
                ),
                child: icon,
              ),
      ),
    );
    final button = Semantics(
      tooltip: tooltip ?? label,
      child: compact
          ? FButton.icon(
              variant: variant,
              size: nested ? FButtonSizeVariant.sm : FButtonSizeVariant.md,
              style: FButtonStyleDelta.delta(
                decoration: selectedDecoration,
                iconContentStyle: FButtonIconContentStyleDelta.delta(
                  padding: EdgeInsetsGeometryDelta.value(
                    EdgeInsets.all(nested ? 6 : 8),
                  ),
                ),
              ),
              selected: selected,
              semanticsLabel: label,
              onPress: onPressed,
              child: iconSlot,
            )
          : FButton(
              variant: variant,
              size: nested ? FButtonSizeVariant.sm : FButtonSizeVariant.md,
              style: FButtonStyleDelta.delta(
                decoration: selectedDecoration,
                contentStyle: FButtonContentStyleDelta.delta(
                  padding: EdgeInsetsGeometryDelta.value(
                    EdgeInsets.symmetric(
                      horizontal: MediaQuery.sizeOf(context).width <= 520
                          ? 3
                          : 7,
                      vertical: MediaQuery.sizeOf(context).height <= 520
                          ? 2
                          : nested
                          ? 4
                          : 8,
                    ),
                  ),
                  spacing: MediaQuery.sizeOf(context).width <= 520 ? 4 : 8,
                ),
              ),
              selected: selected,
              onPress: onPressed,
              mainAxisSize: MainAxisSize.max,
              mainAxisAlignment: MainAxisAlignment.start,
              prefix: iconSlot,
              suffix: trailing,
              child: Expanded(
                child: Text(
                  label,
                  semanticsLabel: nested ? tooltip ?? label : null,
                  style: nested
                      ? TextStyle(
                          fontSize: 12,
                          fontWeight: selected
                              ? FontWeight.w500
                              : FontWeight.w400,
                          color: selected
                              ? palette.selectedForeground
                              : context.theme.colors.mutedForeground,
                        )
                      : TextStyle(
                          color: selected
                              ? palette.selectedForeground
                              : context.theme.colors.mutedForeground,
                          fontWeight: FontWeight.w600,
                        ),
                  maxLines: maxLines,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
    );
    return SizedBox(
      width: double.infinity,
      child: FTooltip(
        tipBuilder: (context, controller) => Text(tooltip ?? label),
        child: button,
      ),
    );
  }
}

/// The label navigates to the section; only the disclosure toggles its children.
class SidebarDisclosure extends StatelessWidget {
  const SidebarDisclosure({
    super.key,
    required this.navigation,
    required this.expanded,
    required this.label,
    required this.onToggle,
    required this.showToggle,
  });
  final Widget navigation;
  final String label;
  final bool expanded, showToggle;
  final VoidCallback onToggle;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color:
          navigation is SidebarNavigationButton &&
              (navigation as SidebarNavigationButton).selected
          ? context.desktopPalette.selected
          : const Color(0x00000000),
      borderRadius: BorderRadius.circular(7),
    ),
    child: Row(
      children: [
        Expanded(child: navigation),
        if (showToggle)
          Semantics(
            expanded: expanded,
            child: FButton.icon(
              key: ValueKey('disclose-$label'),
              size: FButtonSizeVariant.sm,
              variant: FButtonVariant.ghost,
              semanticsLabel: '${expanded ? '收起' : '展开'}$label',
              onPress: onToggle,
              child: Icon(
                expanded ? FLucideIcons.chevronDown : FLucideIcons.chevronRight,
                size: 14,
              ),
            ),
          ),
      ],
    ),
  );
}
