import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show SelectableText;

import 'plugin_application.dart';
import 'plugin_model_catalog.dart';
import 'workspace_controls.dart';

Future<void> showModelUse(
  BuildContext context,
  PluginApplication application,
  PluginModel model,
  VoidCallback? onConnection,
) async {
  final connected =
      application.models.running &&
      application.connection.inspection?.gatewayReady == true;
  final alias = model.clientModelId;
  await showFDialog<void>(
    context: context,
    builder: (ctx, style, animation) => FDialog(
      animation: animation,
      builder: (ctx, _) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('使用模型', style: ctx.theme.typography.display.md),
            Text(
              connected
                  ? model.decides
                        ? '复制下方模型名，用于 NovaDesk 的 /v1/systemone 或 /v1/decisions。'
                        : '在已连接的客户端选择这个 NovaDesk 模型。'
                  : '${model.name} 有 ${model.availableAccounts} 个可用来源。请核对客户端连接。',
            ),
            SelectableText(alias),
            Wrap(
              spacing: 6,
              children: [
                WorkspaceAction('复制客户端模型名', () async {
                  await Clipboard.setData(ClipboardData(text: alias));
                  if (ctx.mounted) Navigator.pop(ctx);
                }, primary: true),
                WorkspaceAction('客户端连接', () {
                  Navigator.pop(ctx);
                  onConnection?.call();
                }),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}
