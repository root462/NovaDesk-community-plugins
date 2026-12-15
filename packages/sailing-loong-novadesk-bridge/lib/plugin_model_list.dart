import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'plugin_model_catalog.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';

class PluginModelList extends StatelessWidget {
  const PluginModelList({
    super.key,
    required this.models,
    required this.busy,
    required this.onSelect,
    required this.onPublish,
    required this.candidates,
    this.onUse,
  });
  final List<PluginModel> models;
  final bool busy;
  final ValueChanged<String> onSelect;
  final ValueChanged<PluginModel>? onUse;
  final void Function(String, bool) onPublish;
  final List<PluginModel>? candidates;
  @override
  Widget build(BuildContext context) => WorkspaceList([
    for (final m in models)
      WorkspaceRow(
        m.name,
        key: ValueKey('model-${m.id}'),
        open: () => onSelect(m.id),
        openKey: ValueKey('open-model-${m.id}'),
        marker: const WorkspaceMarker(FLucideIcons.layers),
        subtitle: m.decides
            ? '决策模型 · SystemOne'
            : '${m.sourceProviders.length} 个应用来源',
        end: Wrap(
          spacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            WorkspacePill(
              '${m.availableAccounts} / ${m.listedAccounts.length} 个账号可提供',
              good: m.availableAccounts > 0,
            ),
            WorkspaceAction(
              !m.published
                  ? '发布模型'
                  : m.availableAccounts > 0
                  ? '使用模型'
                  : '查看来源',
              busy
                  ? null
                  : () {
                      if (!m.published) {
                        onPublish(m.id, true);
                      } else if (m.availableAccounts > 0 && onUse != null) {
                        onUse!(m);
                      } else {
                        onSelect(m.id);
                      }
                    },
              link: m.availableAccounts == 0 && m.published,
            ),
          ],
        ),
      ),
    if (models.isEmpty) const WorkspaceRow('当前范围没有匹配的模型。'),
  ]);
}
