import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'workspace_controls.dart';

typedef WorkspaceSearchResult = ({
  String name,
  String source,
  VoidCallback open,
});
Future<void> searchWorkspace(
  BuildContext context,
  List<WorkspaceSearchResult> entries,
) async {
  var query = '';
  final result = await showFDialog<WorkspaceSearchResult>(
    context: context,
    builder: (context, style, animation) => StatefulBuilder(
      builder: (context, update) {
        final matches = entries.where(
          (e) => '${e.name} ${e.source}'.toLowerCase().contains(
            query.trim().toLowerCase(),
          ),
        );
        return FDialog(
          animation: animation,
          builder: (ctx, _) => Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                WorkspaceSearchField(
                  '搜索应用、账号、模型或操作',
                  (v) => update(() => query = v),
                  autofocus: true,
                ),
                const SizedBox(height: 8),
                Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    children: [
                      for (final e in matches)
                        FItem(
                          title: Text(e.name),
                          subtitle: Text(e.source),
                          onPress: () => Navigator.pop(ctx, e),
                        ),
                      if (matches.isEmpty) const Text('没有匹配的结果。'),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    ),
  );
  if (context.mounted) result?.open();
}
