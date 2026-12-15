import 'dart:async';

import 'login_batch.dart';
import 'login_batch_bar.dart';
import 'model_connection_panel.dart';

import 'package:material_ui/material_ui.dart';

import 'macos_crash_reports.dart';
import 'operation_binding.dart';
import 'operation_log.dart';

import 'package:forui/forui.dart';

import 'desktop_platform.dart';
import 'desktop_theme.dart';
import 'app_theme.dart';
export 'app_theme.dart';
import 'app_sidebar.dart';
import 'codex_accounts.dart';
import 'codex_accounts_panel.dart';
import 'ui_preferences.dart';
import 'account_workspace_registry.dart';
import 'account_details.dart';
import 'workspace_accounts.dart';
import 'workspace_applications.dart';
import 'applications_view_model.dart';
import 'workspace_search.dart';
import 'workspace_distribution.dart';
import 'workspace_tools.dart';
import 'app_updates.dart';
import 'plugin_application.dart';
import 'plugin_accounts.dart';
import 'plugin_accounts_panel.dart';
import 'plugin_model_page.dart';
import 'model_use.dart';
import 'plugin_model_catalog.dart';
import 'invitation_settings.dart';

const _appLocale = Locale('zh', 'CN');

Future<void> main() async {
  OperationLog.startDesktop();
  OperationBinding();
  collectMacCrashReports();
  final preferences = UiPreferences.persistent();
  final invitations = {
    for (final app in InvitationSettings.platforms)
      app: InvitationSettings.persistent(app),
  };
  await Future.wait([
    preferences.load(),
    ...invitations.values.map((settings) => settings.load()),
  ]);
  runApp(AccountToolApp(preferences: preferences, invitations: invitations));
}

class AccountToolApp extends StatefulWidget {
  const AccountToolApp({
    super.key,
    this.preferences,
    this.invitations,
    this.application,
  });
  final UiPreferences? preferences;
  final Map<ManagedApp, InvitationSettings>? invitations;
  final PluginApplication? application;
  @override
  State<AccountToolApp> createState() => _AccountToolAppState();
}

class _AccountToolAppState extends State<AccountToolApp> {
  late final _preferences = widget.preferences ?? UiPreferences();
  late final _invitations =
      widget.invitations ??
      {
        for (final app in InvitationSettings.platforms)
          app: InvitationSettings(app),
      };
  final _routes = OperationNavigation();
  late final _home = _AccountPage(
    preferences: _preferences,
    invitations: _invitations,
    application: widget.application,
  );
  @override
  void dispose() {
    if (widget.preferences == null) _preferences.dispose();
    if (widget.invitations == null) {
      for (final settings in _invitations.values) {
        settings.dispose();
      }
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<ThemeMode>(
    valueListenable: _preferences.themeChanges,
    builder: (context, mode, _) => MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'LoongPass',
      navigatorObservers: [_routes],
      theme: loongPassTheme(Brightness.light),
      darkTheme: loongPassTheme(Brightness.dark),
      themeMode: mode,
      locale: _appLocale,
      localizationsDelegates: FLocalizations.localizationsDelegates,
      supportedLocales: FLocalizations.supportedLocales,
      builder: loongPassThemeBuilder,
      home: _home,
    ),
  );
}

/// Composition owns mounted platform pages; auxiliary pages only read UI snapshots.
class _AccountPage extends StatefulWidget {
  const _AccountPage({
    required this.preferences,
    required this.invitations,
    this.application,
  });
  final UiPreferences preferences;
  final Map<ManagedApp, InvitationSettings> invitations;
  final PluginApplication? application;
  @override
  State<_AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<_AccountPage> {
  final _updates = AppUpdates();
  final _loginBatch = LoginBatch();
  final _registry = AccountWorkspaceRegistry();
  final _codex = CodexAccounts();
  final _workspace = GlobalKey<AppWorkspaceState>();
  final _applicationsPage = GlobalKey<WorkspaceApplicationsState>();
  final _modelPage = GlobalKey<PluginModelServicesPageState>();
  final _activityPage = GlobalKey<WorkspaceActivityPageState>();
  final _distribution = GlobalKey<WorkspaceDistributionState>();
  final _appTabs = {
    for (final app in ManagedApp.values)
      app: ValueNotifier(ApplicationTab.accounts),
  };
  final _settingsTopic = ValueNotifier(SettingsSection.appearance);
  final _codexPanel = GlobalKey<CodexAccountsPanelState>();
  final _pluginPanels = {
    for (final app in ManagedApp.values.where((app) => app != ManagedApp.codex))
      app: GlobalKey<PluginAccountsPanelState>(),
  };
  PluginApplication? _application;
  late ApplicationsViewModel _directory;
  Map<String, String> _modelStatus = const {};
  void _bind(PluginApplication? app) {
    _application = app;
    _directory = ApplicationsViewModel(app?.rewards, app?.models);
    _modelStatus = app?.connection.accountModelStatus ?? const {};
    app?.connection.addListener(_modelsChanged);
  }

  final _selection = ValueNotifier<String?>(null);
  bool _starting = false;
  String? _startError;

  @override
  void initState() {
    super.initState();
    unawaited(_updates.load());
    unawaited(_codex.start());
    _bind(widget.application);
    if (_application == null && nativeAccountsSupported) unawaited(_start());
  }

  Future<void> _start() async {
    if (_starting || _application != null) return;
    setState(() {
      _starting = true;
      _startError = null;
    });
    try {
      final application = await PluginApplication.start(
        language: _appLocale.toLanguageTag(),
      );
      if (!mounted) {
        await application.close();
        return;
      }
      _directory.dispose();
      setState(() => _bind(application));
    } catch (_) {
      if (mounted)
        setState(() => _startError = '账号服务未能启动。旧账号备份会保留，可检查网络与已有进程后重试。');
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  Widget get _status => Builder(
    builder: (context) => Container(
      margin: const EdgeInsets.only(bottom: 18),
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: context.desktopPalette.sidebar,
        borderRadius: context.theme.style.borderRadius.md,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            _starting ? '正在准备账号服务' : '账号服务暂不可用',
            style: context.theme.typography.display.sm.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            _starting ? '服务就绪后会显示本机已保存的账号。' : _startError ?? '当前系统不支持原生账号服务。',
            style: context.theme.typography.body.sm.copyWith(
              color: context.theme.colors.mutedForeground,
            ),
          ),
          if (_starting)
            const Padding(
              padding: EdgeInsets.only(top: 12),
              child: FProgress(),
            ),
          if (_startError != null)
            FButton(
              variant: FButtonVariant.ghost,
              size: FButtonSizeVariant.sm,
              mainAxisSize: MainAxisSize.min,
              child: const Text('重试'),
              onPress: _starting ? null : _start,
            ),
        ],
      ),
    ),
  );
  Widget? get _accountStatus {
    final accounts = _application?.accounts;
    if (accounts == null) return _status;
    if (accounts.catalogReady) return null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: accounts.error == null
          ? const Text('正在刷新模型与额度…')
          : Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                const Text('模型与额度刷新失败'),
                FButton(
                  variant: FButtonVariant.ghost,
                  size: FButtonSizeVariant.sm,
                  mainAxisSize: MainAxisSize.min,
                  onPress: () =>
                      unawaited(accounts.refresh().catchError((_) {})),
                  child: const Text('重试'),
                ),
              ],
            ),
    );
  }

  Map<ManagedApp, Widget> _pages(
    Map<String, String> accountModelStatus,
    List<PluginModel> catalog,
  ) => {
    for (final app in ManagedApp.values)
      app: AccountPresentationScope(
        app: app,
        registry: _registry,
        child: ValueListenableBuilder(
          valueListenable: _appTabs[app]!,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              app == ManagedApp.codex
                  ? CodexAccountsPanel(
                      key: _codexPanel,
                      owner: _codex,
                      embedded: true,
                    )
                  : _application == null
                  ? _status
                  : PluginAccountsPanel(
                      directory: _directory,
                      managedApp: app,
                      key: _pluginPanels[app],
                      accounts: _application!.accounts,
                      loginBatch: _loginBatch,
                      onLoginBatch: _reviewLogins,
                      models: _application!.models,
                      accountModelStatus: accountModelStatus,
                      modelCatalog: catalog,
                      onUseModel: _useModel,
                      onAppModels: () => _appDetail(app, ApplicationTab.models),
                      onAccountUsage: (id) {
                        _workspace.currentState?.selectSection(
                          WorkspaceSection.usage,
                        );
                        _distribution.currentState?.focusAccount(id);
                      },
                      rewards: _application!.rewards,
                      providerIds: providersForApp(app),
                      title: app.label,
                      workspaceHeader: true,
                      onSelectModel: (id) =>
                          _workspace.currentState?.selectModel(id),
                      registrationUrl: widget.invitations[app] == null
                          ? null
                          : () => widget.invitations[app]!.ready
                                ? widget.invitations[app]!.url
                                : null,
                      activate:
                          app == ManagedApp.workbuddy &&
                              workBuddyDesktopSupported
                          ? _application!.activateWorkBuddy
                          : null,
                    ),
            ],
          ),
          builder: (_, tab, panel) => ApplicationDetail(
            viewModel: _directory,
            accountPanel: panel!,
            app: app,
            tab: tab,
            onTab: (next) => _appTabs[app]!.value = next,
            openModel: (id) => _workspace.currentState?.selectModel(id),
            codex: app == ManagedApp.codex ? _codex : null,
            openAccount: _openAccount,
            models: _application?.models,
            rewards: _application?.rewards,
            invitation: widget.invitations[app],
            add: () => _addAccount(app),
            openRewards:
                _application?.rewards.accounts.providers.entries.any(
                      (p) =>
                          app.nativeProviders.contains(p.key) &&
                          (p.key == 'zcode' || p.value['checkin'] == true),
                    ) ==
                    true
                ? () {
                    _openActivity();
                    _activityPage.currentState?.focusApp(app);
                  }
                : null,
          ),
        ),
      ),
  };
  void _useModel(String id) {
    final application = _application;
    final model = application?.models.catalog
        .where((m) => m.id == id)
        .firstOrNull;
    if (application != null &&
        model != null &&
        model.published &&
        model.availableAccounts > 0) {
      showModelUse(context, application, model, _openConnection);
    } else {
      _workspace.currentState?.selectModel(id);
    }
  }

  Future<void> _openConnection() async =>
      _workspace.currentState?.selectSection(WorkspaceSection.connection);
  void _appDetail(ManagedApp app, ApplicationTab tab) {
    _appTabs[app]!.value = tab;
    _workspace.currentState?.selectApp(app);
  }

  void _openAppModels(String provider) {
    final app = ManagedApp.forProvider(provider);
    if (app != null) _appDetail(app, ApplicationTab.models);
  }

  void _pickAccount() async {
    final app = await chooseAccountApp(context);
    if (mounted && app != null) _addAccount(app);
  }

  void _search() {
    final catalog = _application?.models.catalog;
    searchWorkspace(context, [
      for (final section in WorkspaceSection.values)
        (
          name: section.label,
          source: '页面',
          open: () => _workspace.currentState?.selectSection(section),
        ),
      (name: '添加账号', source: '操作', open: _pickAccount),
      (name: '全部账号', source: '应用', open: _openAccounts),
      for (final app in ManagedApp.values)
        (
          name: app.label,
          source: '应用 · ${app.region}',
          open: () => _appDetail(app, ApplicationTab.accounts),
        ),
      for (final a in _registry.accounts)
        (
          name: a.entry.label,
          source: '${a.app.label} · ${a.entry.identity}',
          open: () => _row(a.entry.id, a.app),
        ),
      for (final m in catalog ?? <PluginModel>[])
        if (m.official)
          (
            name: m.name,
            source: '模型',
            open: () => _workspace.currentState?.selectModel(m.id),
          ),
    ]);
  }

  bool _reviewingLogins = false;

  Future<void> _reviewLogins() async {
    final application = _application;
    if (_reviewingLogins || application == null || !mounted) return;
    _reviewingLogins = true;
    try {
      await showFDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (_, style, animation) => FDialog(
          animation: animation,
          constraints: const BoxConstraints(minWidth: 240, maxWidth: 580),
          builder: (ctx, _) => ListenableBuilder(
            listenable: Listenable.merge([_loginBatch, application.accounts]),
            builder: (_, _) {
              final saved = _loginBatch.current(application.accounts.accounts);
              if (saved.isEmpty)
                return FButton(
                  onPress: () => Navigator.pop(ctx),
                  child: const Text('关闭'),
                );
              final last = saved.lastOrNull;
              final app = last == null
                  ? null
                  : ManagedApp.forProvider(last.provider);
              void leave(VoidCallback open) {
                Navigator.pop(ctx);
                open();
              }

              return SingleChildScrollView(
                child: LoginBatchBar(
                  batch: _loginBatch,
                  models: application.models,
                  rewards: application.rewards,
                  onDone: () => Navigator.pop(ctx),
                  onNext: app == null
                      ? null
                      : () => _pluginPanels[app]?.currentState?.repeatLogin(),
                  onOtherApp: () async {
                    final next = await chooseAccountApp(ctx);
                    if (mounted && next != null) {
                      if (next == ManagedApp.codex) {
                        leave(() => _addAccount(next));
                      } else {
                        _addAccount(next);
                      }
                    }
                  },
                  onConnection: () => leave(_openConnection),
                  onModels: () => leave(() {
                    _workspace.currentState?.selectModel(null);
                    _modelPage.currentState?.showAvailableModels();
                  }),
                  onActivate:
                      saved.length == 1 &&
                          app == ManagedApp.workbuddy &&
                          workBuddyDesktopSupported
                      ? () => leave(
                          () => _pluginPanels[app]?.currentState?.activateSaved(
                            saved.single,
                          ),
                        )
                      : null,
                ),
              );
            },
          ),
        ),
      );
    } finally {
      _reviewingLogins = false;
      if (mounted) _loginBatch.clear();
    }
  }

  void _addInPlace(ManagedApp app) {
    if (app == ManagedApp.codex) {
      _codexPanel.currentState?.addAccount();
    } else {
      _pluginPanels[app]?.currentState?.addAccount(quickStart: true);
    }
  }

  void _addAccount(ManagedApp app) {
    _workspace.currentState?.selectApp(app);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _addInPlace(app);
    });
  }

  void _openAccounts() {
    final nav = _workspace.currentState?.detailNavigator;
    if (nav == null) return;
    nav.push<void>(
      PageRouteBuilder(
        settings: const RouteSettings(
          name: '/accounts',
          arguments: '应用 / 全部账号',
        ),
        transitionDuration: Duration.zero,
        reverseTransitionDuration: Duration.zero,
        pageBuilder: (ctx, _, _) => ColoredBox(
          color: ctx.theme.colors.background,
          child: ListenableBuilder(
            listenable: Listenable.merge([
              _registry,
              ?_application?.accounts,
              ?_application?.models,
            ]),
            builder: (_, _) => WorkspaceAccountsPage(
              registry: _registry,
              onOpenApp: _addAccount,
              serviceStatus: _accountStatus,
            ),
          ),
        ),
      ),
    );
  }

  void _openActivity() =>
      _workspace.currentState?.selectSection(WorkspaceSection.activity);
  void _openUpdates() {
    _settingsTopic.value = SettingsSection.updates;
    _workspace.currentState?.selectSection(WorkspaceSection.settings);
  }

  void _modelsChanged() {
    if (!mounted) return;
    final status = _application!.connection.accountModelStatus;
    if (identical(_modelStatus, status)) return;
    setState(() {
      _modelStatus = status;
      if (_application!.models.catalogReady &&
          _selection.value != 'auto' &&
          !_application!.models.catalog.any(
            (model) => model.id == _selection.value,
          )) {
        _selection.value = null;
      }
    });
  }

  void _selectModel(String? id) {
    if (id != null) widget.preferences.rememberItem(model: id);
    _selection.value = id;
  }

  void _openAccount(PluginAccount account) {
    final app = ManagedApp.forProvider(account.provider);
    if (app == null) return;
    _row('${app.name}/${account.key}', app);
  }

  void _row(String id, ManagedApp app) {
    final origin = _workspace.currentState?.detailContext;
    if (origin == null) return;
    showAccountDetails(
      origin,
      listenable: _registry,
      read: () => _registry.entries.where((e) => e.id == id).firstOrNull,
      app: app,
    );
  }

  @override
  void dispose() {
    _directory.dispose();
    _selection.dispose();
    for (final tab in _appTabs.values) {
      tab.dispose();
    }
    _loginBatch.dispose();
    _updates.dispose();
    _codex.dispose();
    _application?.connection.removeListener(_modelsChanged);
    if (_application != null && widget.application == null)
      unawaited(_application!.close());
    _registry.dispose();
    _settingsTopic.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final catalog = _application?.models.catalog ?? const <PluginModel>[];
    final pages = _pages(_modelStatus, catalog);
    final modelIds = [
      if (_application?.models.catalogReady == true) 'auto',
      ...catalog.where((model) => model.official).map((model) => model.id),
    ];
    final sections = <WorkspaceSection, Widget>{
      WorkspaceSection.settings: WorkspaceSettingsPage(
        section: _settingsTopic,
        onOpenAccounts: _openAccounts,
        onOpenRewards: _openActivity,
        preferences: widget.preferences,
        updates: _updates,
      ),
      WorkspaceSection.overview: WorkspaceOverviewPage(
        usage: _application?.usage,
        registry: _registry,
        onOpenApp: _addAccount,
        onManageApp: (app) => _workspace.currentState?.selectApp(app),
        rewards: _application?.rewards,
        onOpenRewards: () {
          _openActivity();
          _activityPage.currentState?.showReceipts();
        },
        openAccounts: _openAccounts,
        openCredits: () =>
            _workspace.currentState?.selectSection(WorkspaceSection.credits),
        openUsage: () {
          _workspace.currentState?.selectSection(WorkspaceSection.usage);
          _distribution.currentState?.focusToday();
        },
        openModel: (id) => _workspace.currentState?.selectModel(id),
        useModel: _useModel,
        serviceStatus: _accountStatus,
      ),
      WorkspaceSection.accounts: WorkspaceApplications(
        key: _applicationsPage,
        viewModel: _directory,
        registry: _registry,
        open: _appDetail,
        add: _pickAccount,
        addForApp: _addAccount,
        openAccount: _openAccount,
        allAccounts: _openAccounts,
        rewards: _application?.rewards,
        models: _application?.models,
      ),
      WorkspaceSection.credits: WorkspaceCreditsPage(
        onAllAccounts: _openAccounts,
        registry: _registry,
        usage: _application?.usage,
        accounts: _application?.accounts,
      ),
      WorkspaceSection.usage: WorkspaceDistribution(
        key: _distribution,
        accountName: (id) => _directory.accountNames[id] ?? id,
        canUseModel: (id) => catalog.any(
          (m) => m.id == id && m.published && m.availableAccounts > 0,
        ),
        useModel: _useModel,
        usage: _application?.usage,
        openModel: (id) => _workspace.currentState?.selectModel(id),
      ),
      WorkspaceSection.connection: _application == null
          ? WorkspacePage(title: '客户端连接', children: [_status])
          : WorkspaceConnectionPage(
              application: _application!,
              openModels: () => _workspace.currentState?.selectModel(null),
              addAccount: _pickAccount,
              openAppModels: _openAppModels,
              openAccount: _openAccount,
              reauthorize: (a) =>
                  _pluginPanels[ManagedApp.forProvider(a.provider)]
                      ?.currentState
                      ?.reauthorize(a),
            ),
      WorkspaceSection.activity: WorkspaceActivityPage(
        key: _activityPage,
        registry: _registry,
        onAdd: _addInPlace,
        rewards: _application?.rewards,
        serviceStatus: _accountStatus,
      ),
    };
    return FScaffold(
      childPad: false,
      child: SafeArea(
        child: ValueListenableBuilder(
          valueListenable: _selection,
          builder: (_, selected, _) => AppWorkspace(
            key: _workspace,
            onOpenApplications: () => _applicationsPage.currentState?.showAll(),
            onSearch: _search,
            onModelBack: () =>
                _modelPage.currentState?.backToPreviousModel() ?? false,
            accountChanges: _registry,
            sidebarApps: () {
              final apps = _registry.view.apps;
              return apps.isEmpty ? null : apps;
            },
            preferences: widget.preferences,
            modelIds: modelIds,
            selectedModelId: selected,
            onSelectModel: _selectModel,
            initialApp: ManagedApp.workbuddy,
            footerBuilder: (context, compact) => AppUpdateBadge(
              updates: _updates,
              compact: compact,
              onOpen: _openUpdates,
            ),
            pages: pages,
            sections: {
              ...sections,
              WorkspaceSection.models: switch (_accountStatus) {
                final status? => WorkspacePage(title: '模型', children: [status]),
                null => PluginModelServicesPage(
                  key: _modelPage,
                  application: _application!,
                  selectedModelId: selected,
                  onSelectModel: _selectModel,
                  onOpenAccount: _openAccount,
                  onReauthorize: (a) =>
                      _pluginPanels[ManagedApp.forProvider(a.provider)]
                          ?.currentState
                          ?.reauthorize(a),
                  onAdd: _pickAccount,
                  onOpenProvider: _openAppModels,
                  onOpenConnection: _openConnection,
                  onUsage: (id) {
                    _workspace.currentState?.selectSection(
                      WorkspaceSection.usage,
                    );
                    _distribution.currentState?.focusModel(id);
                  },
                ),
              },
            },
          ),
        ),
      ),
    );
  }
}

class AccountWorkspacePage extends StatelessWidget {
  const AccountWorkspacePage(
    this.name,
    this.panel, {
    super.key,
    this.showTitle = true,
  });
  final String name;
  final Widget panel;
  final bool showTitle;
  @override
  Widget build(BuildContext context) => DefaultTextStyle(
    style: context.theme.typography.body.sm,
    child: ListView(
      padding: EdgeInsets.fromLTRB(
        context.desktopGutter,
        26,
        context.desktopGutter,
        40,
      ),
      children: [
        if (showTitle) Text(name, style: context.theme.typography.display.xl),
        if (showTitle) const SizedBox(height: 8),
        panel,
      ],
    ),
  );
}
