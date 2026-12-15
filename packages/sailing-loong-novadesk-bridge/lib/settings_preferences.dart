import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show ThemeMode;

import 'app_order_item.dart';
import 'ui_preferences.dart';
import 'workspace_rows.dart';
import 'workspace_controls.dart';

class SettingsOption extends StatelessWidget {
  const SettingsOption({
    super.key,
    required this.title,
    this.description,
    required this.control,
  });
  final String title;
  final String? description;
  final Widget control;

  @override
  Widget build(BuildContext context) {
    final theme = context.theme;
    final label = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          title,
          style: theme.typography.body.sm.copyWith(fontWeight: FontWeight.w600),
        ),
        if (description != null) const SizedBox(height: 4),
        if (description != null)
          Text(
            description!,
            style: theme.typography.body.xs.copyWith(
              color: theme.colors.mutedForeground,
              height: 1.5,
            ),
          ),
      ],
    );
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: theme.colors.border)),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: LayoutBuilder(
          builder: (context, box) {
            if (box.maxWidth <
                460 * MediaQuery.textScalerOf(context).scale(14) / 14) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [label, const SizedBox(height: 8), control],
              );
            }
            return Row(
              children: [
                Expanded(child: label),
                const SizedBox(width: 16),
                Flexible(
                  child: Align(
                    alignment: Alignment.centerRight,
                    child: control,
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _Choice<T> extends StatelessWidget {
  const _Choice({
    super.key,
    required this.value,
    required this.options,
    required this.onChange,
  });
  final T value;
  final Map<T, String> options;
  final ValueChanged<T> onChange;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: context.theme.colors.muted,
      borderRadius: context.theme.style.borderRadius.md,
    ),
    child: Padding(
      padding: const EdgeInsets.all(3),
      child: Wrap(
        spacing: 2,
        runSpacing: 2,
        children: [
          for (final option in options.entries)
            Semantics(
              selected: option.key == value,
              inMutuallyExclusiveGroup: true,
              child: FButton(
                mainAxisSize: MainAxisSize.min,
                size: FButtonSizeVariant.sm,
                variant: option.key == value
                    ? FButtonVariant.outline
                    : FButtonVariant.ghost,
                onPress: () => onChange(option.key),
                child: Text(option.value),
              ),
            ),
        ],
      ),
    ),
  );
}

class SettingsAppearance extends StatelessWidget {
  const SettingsAppearance({
    super.key,
    required this.preferences,
    this.openOrder,
    this.orderKey,
  });
  final UiPreferences preferences;
  final VoidCallback? openOrder;
  final Key? orderKey;
  @override
  Widget build(BuildContext context) => WorkspaceList([
    WorkspaceRow(
      '外观',
      subtitle: '当前显示方案',
      marker: const WorkspaceMarker(FLucideIcons.sun),
      end: _Choice(
        key: const Key('appearance-theme'),
        value: preferences.themeMode,
        options: const {
          ThemeMode.system: '跟随系统',
          ThemeMode.light: '浅色',
          ThemeMode.dark: '深色',
        },
        onChange: preferences.setTheme,
      ),
    ),
    WorkspaceRow(
      '侧栏',
      subtitle: '点一级目录自动展开子项，同一时间最多展开一组。',
      marker: const WorkspaceMarker(FLucideIcons.panelLeft),
      end: WorkspaceAction('应用排序', openOrder, key: orderKey, link: true),
    ),
    WorkspaceRow(
      '账号行距',
      marker: const WorkspaceMarker(FLucideIcons.list),
      end: _Choice(
        key: const Key('account-row-density'),
        value: preferences.comfortable,
        options: const {false: '紧凑', true: '舒适'},
        onChange: preferences.setComfortable,
      ),
    ),
  ]);
}

class SettingsPlatforms extends StatelessWidget {
  const SettingsPlatforms({super.key, required this.preferences});
  final UiPreferences preferences;
  @override
  Widget build(BuildContext context) {
    final titleStyle = context.theme.typography.display.lg.copyWith(
      fontWeight: FontWeight.w600,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              '应用排序',
              key: const Key('platform-order-settings'),
              style: titleStyle,
            ),
            FButton(
              size: FButtonSizeVariant.sm,
              variant: FButtonVariant.ghost,
              mainAxisSize: MainAxisSize.min,
              onPress: preferences.resetOrder,
              child: const Text('恢复默认应用顺序'),
            ),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          '拖动整行或使用箭头排序；开关控制侧栏是否显示。',
          style: context.theme.typography.body.xs.copyWith(
            color: context.theme.colors.mutedForeground,
            height: 1.5,
          ),
        ),
        const SizedBox(height: 8),
        ReorderableList(
          key: const Key('app-order'),
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          itemCount: preferences.appOrder.length,
          onReorderItem: preferences.reorder,
          proxyDecorator: (child, index, animation) => MouseRegion(
            cursor: SystemMouseCursors.grabbing,
            child: ColoredBox(color: context.theme.colors.muted, child: child),
          ),
          itemBuilder: (context, index) {
            final app = preferences.appOrder[index];
            return AppOrderItem(
              key: ValueKey('ordered-${app.name}'),
              app: app,
              index: index,
              canMoveUp: index > 0,
              canMoveDown: index + 1 < preferences.appOrder.length,
              visible: preferences.isAppVisible(app),
              onShow: (show) => preferences.setAppVisible(app, show),
              onMove: (delta) => preferences.reorder(index, index + delta),
            );
          },
        ),
      ],
    );
  }
}
