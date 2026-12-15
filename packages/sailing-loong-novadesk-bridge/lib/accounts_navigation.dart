import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'app_navigation_item.dart';
import 'managed_app.dart';
import 'ui_preferences.dart';

class AccountsNavigation extends StatelessWidget {
  const AccountsNavigation({
    super.key,
    required this.preferences,
    required this.compact,
    required this.active,
    required this.selectedApp,
    required this.onOpen,
    required this.onSelectApp,
    required this.onHideApp,
    this.enabledApps,
  });

  final UiPreferences preferences;
  final bool compact, active;
  final ManagedApp? selectedApp;
  final Set<ManagedApp>? enabledApps;
  final VoidCallback onOpen;
  final ValueChanged<ManagedApp> onSelectApp, onHideApp;

  @override
  Widget build(BuildContext context) {
    final apps = preferences.appOrder
        .where((app) => enabledApps == null || enabledApps!.contains(app))
        .toList();
    final visible = apps.where(preferences.isAppVisible).toList();
    final hidden = apps.where((app) => !preferences.isAppVisible(app)).toList();
    final navigation = SidebarNavigationButton(
      key: const Key('nav-accounts'),
      label: '应用',
      icon: const Icon(FLucideIcons.folderOpen, size: 22),
      compact: compact,
      selected: active,
      onPressed: onOpen,
    );
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SidebarDisclosure(
          navigation: navigation,
          label: '应用',
          expanded: preferences.appsExpanded,
          showToggle: true,
          onToggle: () =>
              preferences.setAppsExpanded(!preferences.appsExpanded),
        ),
        if (preferences.appsExpanded)
          Flexible(
            child: Container(
              constraints: BoxConstraints(
                maxHeight: (MediaQuery.sizeOf(context).height * .32).clamp(
                  0,
                  206,
                ),
              ),
              margin: EdgeInsets.only(
                left: compact ? 4 : 16,
                top: 4,
                bottom: 4,
              ),
              padding: EdgeInsets.only(left: compact ? 3 : 8),
              decoration: BoxDecoration(
                border: Border(
                  left: BorderSide(color: context.theme.colors.border),
                ),
              ),
              child: Column(
                key: const Key('account-apps'),
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Flexible(
                    child: CustomScrollView(
                      key: const PageStorageKey('account-app-scroll'),
                      primary: false,
                      shrinkWrap: true,
                      slivers: [
                        _AppList(
                          visible: visible,
                          preferences: preferences,
                          selected: active ? selectedApp : null,
                          compact: compact,
                          onSelect: onSelectApp,
                          onHide: onHideApp,
                        ),
                      ],
                    ),
                  ),
                  if (hidden.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: FPopoverMenu(
                        menuAnchor: Alignment.bottomLeft,
                        childAnchor: Alignment.bottomRight,
                        menuBuilder: (context, controller, _) => [
                          FItemGroup(
                            children: [
                              for (final app in hidden)
                                FItem(
                                  key: ValueKey('show-${app.name}'),
                                  prefix: ManagedAppIcon(app: app),
                                  title: Text(app.label),
                                  subtitle: Text(app.region),
                                  onPress: () {
                                    preferences.setAppVisible(app, true);
                                    controller.hide();
                                  },
                                ),
                            ],
                          ),
                        ],
                        builder: (context, controller, _) =>
                            SidebarNavigationButton(
                              key: const Key('show-apps'),
                              label: '展示应用',
                              icon: const Icon(FLucideIcons.plus, size: 18),
                              compact: compact,
                              nested: true,
                              selected: false,
                              onPressed: controller.toggle,
                            ),
                      ),
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

class _AppList extends StatefulWidget {
  const _AppList({
    required this.visible,
    required this.preferences,
    required this.selected,
    required this.compact,
    required this.onSelect,
    required this.onHide,
  });
  final List<ManagedApp> visible;
  final ManagedApp? selected;
  final UiPreferences preferences;
  final bool compact;
  final ValueChanged<ManagedApp> onSelect, onHide;

  @override
  State<_AppList> createState() => _AppListState();
}

class _AppListState extends State<_AppList> {
  // Each row is bound to its application. Drag and keyboard actions always
  // consult the current order, including after a preceding row was hidden.
  final _items = <ManagedApp, AppNavigationItem>{};
  @override
  Widget build(BuildContext context) => SliverReorderableList(
    key: const Key('visible-app-order'),
    itemCount: widget.visible.length,
    onReorderItem: (from, to) => widget.preferences.reorder(
      widget.preferences.appOrder.indexOf(widget.visible[from]),
      widget.preferences.appOrder.indexOf(widget.visible[to]),
    ),
    proxyDecorator: (child, index, animation) => MouseRegion(
      cursor: SystemMouseCursors.grabbing,
      child: IgnorePointer(
        child: ColoredBox(color: context.theme.colors.muted, child: child),
      ),
    ),
    itemBuilder: (context, index) {
      final app = widget.visible[index];
      final selected = widget.selected == app;
      final previous = _items[app];
      if (previous != null &&
          previous.index == index &&
          previous.compact == widget.compact &&
          previous.selected == selected)
        return previous;
      return _items[app] = AppNavigationItem(
        key: ValueKey('visible-${app.name}'),
        app: app,
        index: index,
        compact: widget.compact,
        nested: true,
        selected: selected,
        onPressed: () => widget.onSelect(app),
        onHide: () => widget.onHide(app),
        onMove: (delta) {
          final target = index + delta;
          if (target >= 0 && target < widget.visible.length) {
            widget.preferences.reorder(
              widget.preferences.appOrder.indexOf(app),
              widget.preferences.appOrder.indexOf(widget.visible[target]),
            );
          }
        },
      );
    },
  );
}
