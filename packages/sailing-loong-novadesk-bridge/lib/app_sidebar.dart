import 'workspace_visibility.dart';

import 'package:flutter/widgets.dart';
import 'package:flutter/services.dart';

import 'operation_binding.dart';
import 'operation_log.dart';

import 'package:forui/forui.dart';

import 'package:material_ui/material_ui.dart' show MaterialPage, Scaffold;

import 'desktop_theme.dart';
import 'workspace_toolbar.dart';
import 'app_navigation_item.dart';
import 'accounts_navigation.dart';
import 'models_navigation.dart';
import 'managed_app.dart';
import 'ui_preferences.dart';
import 'workspace_tools.dart';
export 'managed_app.dart';

enum WorkspaceSection {
  overview('首页', FLucideIcons.panelsTopLeft),
  accounts('应用', FLucideIcons.folderOpen),
  models('模型', FLucideIcons.layers),
  activity('辅助签到', FLucideIcons.calendarCheck),
  credits('额度与到期', FLucideIcons.wallet),
  usage('调用用量', FLucideIcons.activity),
  connection('客户端连接', FLucideIcons.plug),
  settings('设置', FLucideIcons.slidersHorizontal);

  const WorkspaceSection(this.label, this.icon);
  final String label;
  final IconData icon;
}

/// Navigation owns only view state. Every platform remains mounted so drafts,
/// account owners and in-progress operations survive navigation unchanged.
class AppWorkspace extends StatefulWidget {
  const AppWorkspace({
    super.key,
    required this.pages,
    this.initialApp = ManagedApp.zcode,
    this.enabledApps,
    this.preferences,
    this.sections = const {},
    this.footerBuilder,
    this.modelIds = const [],
    this.selectedModelId,
    this.onSelectModel,
    this.onOpenApplications,
    this.onSearch,
    this.onModelBack,
    this.accountChanges,
    this.sidebarApps,
  });
  final VoidCallback? onSearch;
  final VoidCallback? onOpenApplications;
  final bool Function()? onModelBack;
  final Listenable? accountChanges;
  final Set<ManagedApp>? Function()? sidebarApps;
  final Map<ManagedApp, Widget> pages;
  final ManagedApp initialApp;
  final Set<ManagedApp>? enabledApps;
  final UiPreferences? preferences;
  final Map<WorkspaceSection, Widget> sections;
  final Widget Function(BuildContext, bool compact)? footerBuilder;
  final List<String> modelIds;
  final String? selectedModelId;
  final ValueChanged<String?>? onSelectModel;
  @override
  State<AppWorkspace> createState() => AppWorkspaceState();
}

class AppWorkspaceState extends State<AppWorkspace> {
  late ManagedApp _selected = widget.initialApp;
  late bool _all = widget.sections.containsKey(WorkspaceSection.accounts);
  late WorkspaceSection _section =
      widget.sections.containsKey(WorkspaceSection.overview)
      ? WorkspaceSection.overview
      : WorkspaceSection.accounts;
  late final UiPreferences _preferences = widget.preferences ?? UiPreferences();

  String? _detailTitle;
  late final _routes = _WorkspaceNavigation((title) {
    if (mounted && _detailTitle != title) setState(() => _detailTitle = title);
  });
  @override
  void initState() {
    super.initState();
    _recordPage();
  }

  void _recordPage() {
    final log = OperationLog.current;
    if (log == null) return;
    log.page = _section == WorkspaceSection.accounts && !_all
        ? 'accounts.${_selected.name}'
        : _section.name;
    log.record('navigation.page', target: log.page);
  }

  final _history =
      <({WorkspaceSection section, ManagedApp? app, String? model})>[];
  void _remember() {
    final here = (
      section: _section,
      app: _all ? null : _selected,
      model: widget.selectedModelId,
    );
    if (_history.lastOrNull != here) _history.add(here);
  }

  void _back() {
    final nav = _contentNavigator.currentState;
    if (nav != null && nav.canPop()) {
      nav.pop();
      return;
    }
    if (_section == WorkspaceSection.models &&
        widget.selectedModelId != null &&
        widget.onModelBack?.call() == true)
      return;
    if (_history.isEmpty) return;
    final last = _history.removeLast();
    if (last.section == WorkspaceSection.models)
      widget.onSelectModel?.call(last.model);
    if (last.section == WorkspaceSection.accounts)
      _preferences.setAppsExpanded(true);
    if (last.section == WorkspaceSection.models)
      _preferences.setModelsExpanded(true);
    setState(() {
      _section = last.section;
      _all = last.app == null;
      if (last.app != null) _selected = last.app!;
    });
    _recordPage();
  }

  final _contentNavigator = GlobalKey<NavigatorState>();
  NavigatorState? get detailNavigator => _contentNavigator.currentState;
  BuildContext? get detailContext =>
      _contentNavigator.currentState?.overlay?.context;
  void _returnToSection() =>
      _contentNavigator.currentState?.popUntil((route) => route.isFirst);

  void selectApp(ManagedApp app) {
    if (widget.enabledApps != null && !widget.enabledApps!.contains(app))
      return;
    if (_section != WorkspaceSection.accounts || _all || _selected != app)
      _remember();
    _returnToSection();
    _preferences.setAppVisible(app, true);
    _preferences.setAppsExpanded(true);
    setState(() {
      _selected = app;
      _all = false;
      _section = WorkspaceSection.accounts;
    });
    _recordPage();
  }

  void selectSection(WorkspaceSection section) {
    if (section != WorkspaceSection.accounts &&
        section != WorkspaceSection.models) {
      _preferences.setAppsExpanded(false);
      _preferences.setModelsExpanded(false);
    }
    if (_section != section || section == WorkspaceSection.accounts && !_all)
      _remember();
    if (section == WorkspaceSection.accounts) {
      _preferences.setAppsExpanded(true);
      widget.onOpenApplications?.call();
    }
    if (section == WorkspaceSection.models)
      _preferences.setModelsExpanded(true);
    _returnToSection();
    setState(() {
      if (section == WorkspaceSection.accounts) _all = true;
      _section = section;
    });
    _recordPage();
  }

  void selectModel(String? id) {
    OperationLog.current?.record(
      'navigation.model',
      target: id == null ? 'catalog' : 'detail',
    );
    if (_section == WorkspaceSection.models && widget.selectedModelId != id)
      _remember();
    widget.onSelectModel?.call(id);
    selectSection(WorkspaceSection.models);
  }

  Widget _modelsNavigation(bool compact) => ModelsNavigation(
    preferences: _preferences,
    compact: compact,
    active: _section == WorkspaceSection.models,
    modelIds: widget.modelIds,
    selectedModelId: widget.selectedModelId,
    onOpen: () => selectModel(null),
    onSelectModel: selectModel,
  );

  Widget _accountNavigation(bool compact) => AccountsNavigation(
    preferences: _preferences,
    compact: compact,
    active: _section == WorkspaceSection.accounts,
    selectedApp: _all ? null : _selected,
    enabledApps: widget.enabledApps ?? widget.sidebarApps?.call(),
    onOpen: () => selectSection(WorkspaceSection.accounts),
    onSelectApp: selectApp,
    onHideApp: _hideApp,
  );
  // Primary navigation has fixed labels and icons. Only the previous and
  // next selection need a different button when switching sections.
  final _buttons = <(WorkspaceSection, bool, bool), SidebarNavigationButton>{};
  Widget _navigation(WorkspaceSection section, bool compact) {
    final child = switch (section) {
      WorkspaceSection.accounts =>
        widget.accountChanges == null
            ? _accountNavigation(compact)
            : ListenableBuilder(
                listenable: widget.accountChanges!,
                builder: (context, _) => _accountNavigation(compact),
              ),
      WorkspaceSection.models => _modelsNavigation(compact),
      _ => _buttons.putIfAbsent(
        (section, compact, _section == section),
        () => SidebarNavigationButton(
          key: ValueKey('nav-${section.name}'),
          label: section.label,
          icon: Icon(section.icon, size: 22),
          compact: compact,
          selected: _section == section,
          onPressed: () => selectSection(section),
        ),
      ),
    };
    final entry = Padding(
      padding: EdgeInsets.fromLTRB(
        MediaQuery.sizeOf(context).width <= 520 ? 4 : 8,
        0,
        MediaQuery.sizeOf(context).width <= 520 ? 4 : 8,
        MediaQuery.sizeOf(context).height < 520 ? 1 : 3,
      ),
      child: child,
    );
    final expanded = switch (section) {
      WorkspaceSection.accounts => _preferences.appsExpanded,
      WorkspaceSection.models => !compact && _preferences.modelsExpanded,
      _ => false,
    };
    // Primary entries keep their height. Only the open child list can scroll
    // within the space left over, and short lists keep their natural height.
    return expanded ? Flexible(child: entry) : entry;
  }

  void _hideApp(ManagedApp app) {
    if (_selected == app) setState(() => _all = true);
    _preferences.setAppVisible(app, false);
  }

  @override
  void dispose() {
    if (widget.preferences == null) _preferences.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => UiPreferencesScope(
    preferences: _preferences,
    child: ListenableBuilder(
      listenable: _preferences,
      builder: (context, _) => LayoutBuilder(
        builder: (context, constraints) {
          final textScale = (MediaQuery.textScalerOf(context).scale(14) / 14)
              .clamp(1.0, double.infinity);
          final narrow = constraints.maxWidth <= 520;
          const compact = false;
          final short = constraints.maxHeight <= 520;
          final colors = context.theme.colors;
          final sections = {
            WorkspaceSection.accounts: const Center(child: Text('选择平台以管理账号。')),
            WorkspaceSection.settings: WorkspaceSettingsPage(
              preferences: _preferences,
            ),
            ...widget.sections,
          };
          final order = WorkspaceSection.values
              .where(sections.containsKey)
              .toList();
          final platformPage = _section == WorkspaceSection.accounts && !_all;
          final compactApp = platformPage && constraints.maxWidth <= 655;
          final brand = Image.asset(
            'assets/branding/loongpass.png',
            key: const Key('app-brand'),
            width: 30,
            height: 30,
            excludeFromSemantics: true,
            filterQuality: FilterQuality.high,
          );
          final sidebarWidth =
              (narrow
                  ? 124.0
                  : (constraints.maxWidth * .25).clamp(168.0, 198.0)) *
              textScale.clamp(1, 1.3);
          final sidebar = DecoratedBox(
            decoration: BoxDecoration(
              color: context.desktopPalette.sidebar,
              border: Border(right: BorderSide(color: colors.border)),
            ),
            child: SizedBox(
              key: const Key('app-sidebar'),
              width: sidebarWidth,
              child: Column(
                children: [
                  SizedBox(
                    height: short
                        ? 32
                        : (narrow || constraints.maxHeight < 670 ? 46 : 62),
                    child: Padding(
                      padding: EdgeInsets.symmetric(
                        horizontal: narrow ? 8 : 13,
                      ),
                      child: Row(
                        children: [
                          SizedBox.square(
                            dimension: narrow || short ? 22 : 27,
                            child: brand,
                          ),
                          const SizedBox(width: 6),
                          Flexible(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(
                                'LoongPass',
                                style: context.theme.typography.body.sm
                                    .copyWith(
                                      fontSize: narrow ? 16 : 22,
                                      fontWeight: FontWeight.w700,
                                      letterSpacing: -1.3,
                                    ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final section in order.where(
                          (s) => s != WorkspaceSection.settings,
                        )) ...[
                          if (section == WorkspaceSection.activity ||
                              section == WorkspaceSection.connection)
                            Container(
                              margin: EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: short ? 2 : 8,
                              ),
                              height: 1,
                              color: colors.border,
                            ),
                          _navigation(section, compact),
                        ],
                      ],
                    ),
                  ),
                  _navigation(WorkspaceSection.settings, compact),

                  if (_preferences.error != null)
                    FButton(
                      variant: FButtonVariant.ghost,
                      size: FButtonSizeVariant.sm,
                      mainAxisSize: MainAxisSize.min,
                      onPress: () => selectSection(WorkspaceSection.settings),
                      child: const Text('布局尚未保存'),
                    ),
                  const SizedBox(height: 6),
                ],
              ),
            ),
          );
          // Hide a page's tooltips and menus in the same frame as their anchors.
          final pages = IndexedStack(
            index: platformPage
                ? _selected.index
                : ManagedApp.values.length + order.indexOf(_section),
            sizing: StackFit.expand,
            children: [
              for (final app in ManagedApp.values)
                WorkspacePane(
                  key: ValueKey('page-${app.name}'),
                  active: platformPage && _selected == app,
                  child:
                      widget.pages[app] ??
                      Center(child: Text('${app.label} 尚未接入')),
                ),
              for (final section in order)
                WorkspacePane(
                  key: ValueKey('section-${section.name}'),
                  active: !platformPage && _section == section,
                  child: sections[section]!,
                ),
            ],
          );
          return CallbackShortcuts(
            bindings: {
              if (widget.onSearch != null) ...{
                const SingleActivator(LogicalKeyboardKey.keyK, meta: true):
                    widget.onSearch!,
                const SingleActivator(LogicalKeyboardKey.keyK, control: true):
                    widget.onSearch!,
              },
            },
            child: Focus(
              autofocus: true,
              child: Scaffold(
                backgroundColor: colors.background,
                body: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!compactApp) sidebar,
                    Expanded(
                      key: const ValueKey('workspace-body'),
                      child: Column(
                        children: [
                          if (compactApp && _detailTitle == null)
                            _CompactApplicationBar(
                              app: _selected,
                              apps: _preferences.appOrder.where(
                                (a) => widget.enabledApps?.contains(a) ?? true,
                              ),
                              sections: order,
                              openApp: selectApp,
                              openSection: (section) =>
                                  section == WorkspaceSection.models
                                  ? selectModel(null)
                                  : selectSection(section),
                              onBack: _back,
                              onSearch: widget.onSearch,
                            )
                          else
                            WorkspaceToolbar(
                              title:
                                  _detailTitle ??
                                  (platformPage
                                      ? '应用 / ${_selected.label}'
                                      : (_section == WorkspaceSection.models &&
                                                widget.selectedModelId != null
                                            ? '模型 / ${widget.selectedModelId == 'auto' ? 'LoongPass Auto' : widget.selectedModelId}'
                                            : _section.label)),
                              onBack: _back,
                              onSearch: widget.onSearch,
                              action: widget.footerBuilder?.call(context, true),
                            ),
                          Expanded(
                            child: NavigatorPopHandler<void>(
                              onPopWithResult: (_) =>
                                  _contentNavigator.currentState?.maybePop(),
                              child: Semantics(
                                container: true,
                                explicitChildNodes: true,
                                child: Navigator(
                                  key: _contentNavigator,
                                  observers: [_routes],
                                  pages: [
                                    MaterialPage<void>(
                                      key: const ValueKey('workspace-root'),
                                      child: pages,
                                    ),
                                  ],
                                  onDidRemovePage: (_) {},
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    ),
  );
}

class _CompactApplicationBar extends StatelessWidget {
  const _CompactApplicationBar({
    required this.app,
    required this.apps,
    required this.sections,
    required this.openApp,
    required this.openSection,
    required this.onBack,
    this.onSearch,
  });
  final ManagedApp app;
  final Iterable<ManagedApp> apps;
  final Iterable<WorkspaceSection> sections;
  final ValueChanged<ManagedApp> openApp;
  final ValueChanged<WorkspaceSection> openSection;
  final VoidCallback onBack;
  final VoidCallback? onSearch;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
    decoration: BoxDecoration(
      border: Border(bottom: BorderSide(color: context.theme.colors.border)),
    ),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Flexible(
          child: FPopoverMenu(
            menuAnchor: Alignment.topLeft,
            childAnchor: Alignment.bottomLeft,
            menuBuilder: (ctx, c, _) => [
              FItemGroup(
                children: [
                  FItem(
                    title: const Text('返回'),
                    onPress: () {
                      c.hide();
                      onBack();
                    },
                  ),
                  if (onSearch != null)
                    FItem(
                      title: const Text('搜索'),
                      onPress: () {
                        c.hide();
                        onSearch!();
                      },
                    ),
                  for (final section in sections)
                    FItem(
                      key: ValueKey('nav-${section.name}'),
                      prefix: Icon(section.icon),
                      title: Text(section.label),
                      onPress: () {
                        c.hide();
                        openSection(section);
                      },
                    ),
                ],
              ),
            ],
            builder: (ctx, c, _) => FButton(
              key: const Key('compact-workspace-menu'),
              variant: FButtonVariant.ghost,
              size: FButtonSizeVariant.sm,
              mainAxisSize: MainAxisSize.min,
              prefix: Image.asset(
                'assets/branding/loongpass.png',
                width: 22,
                height: 22,
              ),
              onPress: c.toggle,
              child: const Flexible(
                child: Text(
                  'LoongPass',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(width: 8),
        Flexible(
          flex: 1,
          child: FPopoverMenu(
            menuAnchor: Alignment.topRight,
            childAnchor: Alignment.bottomRight,
            menuBuilder: (ctx, c, _) => [
              FItemGroup(
                children: [
                  for (final a in apps)
                    FItem(
                      prefix: Image.asset(a.iconAsset, width: 18, height: 18),
                      title: Text('${a.navigationLabel} · ${a.region}'),
                      onPress: () {
                        c.hide();
                        openApp(a);
                      },
                    ),
                ],
              ),
            ],
            builder: (ctx, c, _) => FButton(
              key: const Key('compact-app-menu'),
              variant: FButtonVariant.outline,
              size: FButtonSizeVariant.sm,
              mainAxisSize: MainAxisSize.min,
              suffix: const Icon(FLucideIcons.chevronDown, size: 14),
              onPress: c.toggle,
              child: Flexible(
                child: Text(
                  app.navigationLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  );
}

class _WorkspaceNavigation extends OperationNavigation {
  _WorkspaceNavigation(this.onPage);
  final ValueChanged<String?> onPage;
  @override
  void didChangeTop(Route<dynamic> topRoute, Route<dynamic>? previousTopRoute) {
    super.didChangeTop(topRoute, previousTopRoute);
    if (topRoute is! PageRoute) return;
    final label = topRoute.settings.arguments;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (topRoute.isCurrent) onPage(label is String ? label : null);
    });
  }
}
