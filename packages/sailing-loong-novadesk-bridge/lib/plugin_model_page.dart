import 'workspace_visibility.dart';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'model_use.dart';

import 'package:forui/forui.dart';

import 'operation_binding.dart';
import 'model_workspace_view_model.dart';
import 'model_auto_summary.dart';
import 'plugin_accounts.dart';
import 'plugin_application.dart';
import 'model_plans_view.dart';
import 'plugin_model_accounts.dart';
import 'managed_app.dart';
import 'plugin_model_catalog.dart';
import 'plugin_model_service.dart';
import 'model_coverage_matrix.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';
import 'plugin_model_list.dart';
import 'model_connection_panel.dart';
import 'workspace_page.dart';

class PluginModelServicesPage extends StatefulWidget {
  const PluginModelServicesPage({
    super.key,
    required this.application,
    this.selectedModelId,
    this.onSelectModel,
    this.onOpenAccount,
    this.onReauthorize,
    this.onAdd,
    this.onOpenProvider,
    this.onOpenConnection,
    this.onUsage,
  });
  final VoidCallback? onOpenConnection, onAdd;
  final ValueChanged<String>? onOpenProvider;
  final ValueChanged<String>? onUsage;
  final PluginApplication application;
  final String? selectedModelId;
  final ValueChanged<String?>? onSelectModel;
  final ValueChanged<PluginAccount>? onOpenAccount, onReauthorize;
  @override
  State<PluginModelServicesPage> createState() =>
      PluginModelServicesPageState();
}

class PluginModelServicesPageState extends State<PluginModelServicesPage> {
  late var vm = ModelWorkspaceViewModel(widget.application.models);
  bool _coverage = false, _fromCatalog = false;
  String? _coverageProvider;
  final _search = TextEditingController();
  final _autoSearch = TextEditingController();
  late final _path = <String>[?widget.selectedModelId];

  @override
  void didUpdateWidget(PluginModelServicesPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.application.models != widget.application.models) {
      vm.dispose();
      vm = ModelWorkspaceViewModel(widget.application.models);
      _search.clear();
    }
    if (oldWidget.selectedModelId != widget.selectedModelId &&
        _path.lastOrNull != widget.selectedModelId) {
      _fromCatalog = false;
      _path
        ..clear()
        ..addAll([?widget.selectedModelId]);
    }
  }

  void showAvailableModels() {
    _select(null);
    _search.clear();
    vm.search('');
    vm.setShowAll(true);
  }

  void _select(String? id) {
    if (id == _path.lastOrNull) return;
    setState(() {
      if (id == null) {
        _path.clear();
      } else if (_path.contains(id)) {
        _path.removeRange(_path.indexOf(id) + 1, _path.length);
      } else {
        if (_path.isEmpty) _fromCatalog = true;
        _path.add(id);
      }
    });
    widget.onSelectModel?.call(id);
  }

  bool backToPreviousModel() {
    if (_path.isEmpty || _path.length == 1 && !_fromCatalog) return false;
    _back();
    return true;
  }

  void _back() {
    if (_path.isEmpty) return;
    setState(_path.removeLast);
    widget.onSelectModel?.call(_path.lastOrNull);
  }

  Future<void> _use(PluginModel model) =>
      showModelUse(context, widget.application, model, widget.onOpenConnection);

  Future<void> _publish(PluginModel model, bool value) async {
    if (!value &&
        !await confirmWorkspaceChange(
          context,
          '停止发布 ${model.name}',
          model.decides
              ? '客户端将无法再调用此决策模型。'
              : '所有客户端和 LoongPass Auto 将不再使用此模型。',
          '停止发布',
        ))
      return;
    await vm.publish(model.id, value);
  }

  @override
  void dispose() {
    _search.dispose();
    _autoSearch.dispose();
    vm.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => CallbackShortcuts(
    bindings: {
      if (_path.isNotEmpty)
        const SingleActivator(LogicalKeyboardKey.escape): _back,
    },
    child: FocusScope(
      child: IndexedStack(
        sizing: StackFit.expand,
        index: _path.length,
        children: [
          _page(null),
          for (final id in _path)
            Focus(key: ValueKey(id), autofocus: true, child: _page(id)),
        ],
      ),
    ),
  );

  Widget _page(String? id) {
    final app = widget.application;
    return WorkspaceBuilder(
      selected: id == _path.lastOrNull,
      listenable: Listenable.merge([
        vm,
        app.models,
        app.connection,
        if (id != null && id != 'auto') app.usage,
        _autoSearch,
      ]),
      builder: (context, _) {
        final auto = id == 'auto';
        final routing = auto ? app.connection.routing : null;
        final (:selected, :visible, :noSources) = vm.snapshot(
          id,
          candidates: routing?.candidates,
          queryOverride: auto ? _autoSearch.text.trim().toLowerCase() : null,
        );
        return WorkspacePage(
          title: selected?.name ?? (auto ? 'LoongPass Auto' : '模型'),
          action: selected != null
              ? Wrap(
                  spacing: 8,
                  runSpacing: 5,
                  children: [
                    if (selected.published && selected.availableAccounts > 0)
                      WorkspaceAction(
                        '使用模型',
                        () => _use(selected),
                        primary: true,
                      ),
                    if (selected.published)
                      WorkspaceAction(
                        '复制客户端模型名',
                        () => Clipboard.setData(
                          ClipboardData(
                            text: selected.clientModelId,
                          ),
                        ),
                      ),
                    if (selected.official)
                      WorkspaceAction(
                        selected.published ? '调整发布范围' : '发布模型',
                        () => _publish(selected, !selected.published),
                      ),
                  ],
                )
              : selected == null && !auto
              ? FButton(
                  variant: FButtonVariant.outline,
                  size: FButtonSizeVariant.sm,
                  mainAxisSize: MainAxisSize.min,
                  prefix: const Icon(FLucideIcons.cable, size: 16),
                  onPress:
                      widget.onOpenConnection ??
                      () =>
                          showModelConnectionSheet(context, vm, app.connection),
                  child: const Text('客户端连接'),
                )
              : FButton(
                  variant: FButtonVariant.outline,
                  size: FButtonSizeVariant.sm,
                  mainAxisSize: MainAxisSize.min,
                  prefix: const Icon(FLucideIcons.arrowLeft, size: 16),
                  onPress: _back,
                  child: Text(_path.length > 1 ? '返回' : '全部模型'),
                ),
          children: [
            if (selected == null && !auto)
              WorkspaceTabs(
                ['已发布', '全部模型', '账号覆盖'],
                _coverage
                    ? 2
                    : vm.showAll
                    ? 1
                    : 0,
                (i) {
                  setState(() => _coverage = i == 2);
                  vm.setShowAll(i != 0);
                },
              ),
            if (app.connection.busy) const Text('正在更新 NovaDesk 连接…'),
            if (app.connection.error != null)
              const Text('NovaDesk 连接配置尚未同步完成。已连接的配置会自动重试，也可在连接设置中重新连接。'),
            if (vm.error case final error?) Text(error),
            if (selected != null) ...[
              WorkspaceFigures([
                (
                  '可提供 / 来源账号',
                  '${selected.availableAccounts} / ${selected.listedAccounts.length}',
                ),
                ('近 7 天实际调用', app.usage.modelCallCountLabel(selected.id)),
                (
                  selected.decides ? 'NovaDesk 决策' : 'NovaDesk / Auto',
                  selected.published ? '已发布' : '未发布',
                ),
              ]),
              const WorkspaceSectionTitle('按应用看来源'),
              WorkspaceList([
                for (final provider in selected.sourceProviders)
                  WorkspaceRow(
                    modelSourceName(provider),
                    marker: switch (ManagedApp.forProvider(provider)) {
                      final app? => Image.asset(
                        app.iconAsset,
                        width: 28,
                        height: 28,
                      ),
                      null => null,
                    },
                    open: widget.onOpenProvider == null
                        ? null
                        : () => widget.onOpenProvider!(provider),
                    subtitle: [
                      vm.service.allowsModel(provider, selected.id)
                          ? '应用已开放'
                          : '应用未开放',
                      if (selected.planRestrictedAccounts
                              .where((a) => a.provider == provider)
                              .length
                          case final n when n > 0)
                        '$n 个账号的套餐未开放',
                    ].join(' · '),
                    end: WorkspacePill(
                      '${selected.bindings.where((b) => b.account.provider == provider && b.available).map((b) => b.account.key).toSet().length} / ${selected.listedAccounts.where((a) => a.provider == provider).length} 个账号可提供',
                    ),
                  ),
              ]),
              WorkspaceSectionTitle(
                '来源账号',
                action: widget.onUsage == null ? null : '查看此模型的调用',
                onAction: () => widget.onUsage?.call(selected.id),
              ),
              PluginModelAccounts(
                key: ValueKey(('sources', selected.id)),
                model: selected,
                onOpenAccount: widget.onOpenAccount,
                onReauthorize: widget.onReauthorize,
              ),
              if (selected.bindings.isNotEmpty)
                FAccordion(
                  children: [
                    FAccordionItem(
                      title: const Text('应用与套餐'),
                      child: ModelPlansView(
                        key: ValueKey(selected.id),
                        model: selected,
                        service: vm.service,
                        onOpenAccount: widget.onOpenAccount,
                      ),
                    ),
                  ],
                ),
            ] else if (!auto && noSources) ...[
              Text('尚未连接应用', style: context.theme.typography.body.lg),
              const SizedBox(height: 8),
              const Text('在「应用」中添加支持模型服务的账号。'),
              if (widget.onAdd != null)
                Align(
                  alignment: Alignment.centerLeft,
                  child: WorkspaceAction('添加账号', widget.onAdd, primary: true),
                ),
            ] else ...[
              if (auto)
                ModelAutoSettings(
                  routing: routing!,
                  running: app.models.running,
                  busy: vm.busy,
                  onChange: vm.selectPriority,
                ),
              if (auto) const SizedBox(height: 20),
              if (auto)
                Text(
                  '模型顺序 · 在 NovaDesk「路由」中调整',
                  style: context.theme.typography.body.lg.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              if (auto) const SizedBox(height: 12),
              LayoutBuilder(
                builder: (context, box) => Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  spacing: 12,
                  runSpacing: 8,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    SizedBox(
                      width:
                          box.maxWidth <
                              520 *
                                  MediaQuery.textScalerOf(context).scale(14) /
                                  14
                          ? box.maxWidth
                          : 285,
                      child: OperationControl.modelSearch.mark(
                        FTextField(
                          key: const Key('model-search'),
                          hint: '搜索模型、应用或账号',
                          size: FTextFieldSizeVariant.sm,
                          prefixBuilder: (context, style, variants) =>
                              const Icon(FLucideIcons.search, size: 16),
                          control: FTextFieldControl.managed(
                            controller: auto ? _autoSearch : _search,
                            onChange: (value) {
                              if (!auto) vm.search(value.text);
                            },
                          ),
                        ),
                      ),
                    ),
                    if (_coverage && !auto)
                      SizedBox(
                        width: 180,
                        child: FSelect<String>(
                          hint: '应用与地区',
                          size: FTextFieldSizeVariant.sm,
                          items: {
                            '全部应用与地区': '',
                            for (final p
                                in app.models.grants
                                    .map((g) => g.account.provider)
                                    .toSet())
                              modelSourceName(p): p,
                          },
                          control: FSelectControl.lifted(
                            value: _coverageProvider ?? '',
                            onChange: (v) => setState(
                              () => _coverageProvider = v == null || v.isEmpty
                                  ? null
                                  : v,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              if (!auto && !_coverage) ...[
                WorkspaceList([
                  WorkspaceRow(
                    'LoongPass Auto',
                    key: const Key('open-auto-routing'),
                    marker: const WorkspaceMarker(FLucideIcons.workflow),
                    open: () => _select('auto'),
                    subtitle:
                        app.connection.autoPriority ==
                            AutoRoutingPriority.modelOrder
                        ? '按 NovaDesk 顺序'
                        : '额度到期优先',
                    end: WorkspaceAction(
                      '查看策略',
                      () => _select('auto'),
                      link: true,
                    ),
                  ),
                ]),
                const WorkspaceSectionTitle('具体模型'),
              ],
              if (_coverage && !auto)
                ModelCoverageMatrix(
                  models: app.models.catalog.where((m) => m.official).toList(),
                  service: app.models,
                  query: vm.query,
                  provider: _coverageProvider,
                  onModel: _select,
                  onAccount: widget.onOpenAccount,
                )
              else
                PluginModelList(
                  models: visible,
                  candidates: routing?.candidates,
                  onUse: _use,
                  busy: vm.busy,
                  onSelect: _select,
                  onPublish: (id, value) =>
                      _publish(visible.singleWhere((m) => m.id == id), value),
                ),
            ],
          ],
        );
      },
    );
  }
}
