import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

class WorkspaceToolbar extends StatelessWidget {
  const WorkspaceToolbar({
    super.key,
    required this.title,
    required this.onBack,
    this.onSearch,
    this.action,
  });
  final String title;
  final VoidCallback onBack;
  final VoidCallback? onSearch;
  final Widget? action;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final wide = box.maxWidth > 460;
      return Container(
        height: 55,
        padding: EdgeInsets.symmetric(horizontal: wide ? 24 : 7),
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(color: context.theme.colors.border),
          ),
        ),
        child: Row(
          children: [
            FButton.icon(
              variant: FButtonVariant.ghost,
              size: FButtonSizeVariant.sm,
              key: const Key('workspace-back'),
              semanticsLabel: '返回',
              onPress: onBack,
              child: const Icon(FLucideIcons.arrowLeft, size: 18),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.theme.typography.body.sm.copyWith(
                  color: context.theme.colors.mutedForeground,
                ),
              ),
            ),
            if (onSearch != null && wide)
              FButton(
                variant: FButtonVariant.outline,
                size: FButtonSizeVariant.sm,
                onPress: onSearch,
                prefix: const Icon(FLucideIcons.search, size: 16),
                child: const Text('搜索应用、账号、模型或操作    ⌘ K'),
              )
            else if (onSearch != null)
              FButton.icon(
                variant: FButtonVariant.outline,
                size: FButtonSizeVariant.sm,
                semanticsLabel: '搜索应用、账号、模型或操作',
                onPress: onSearch,
                child: const Icon(FLucideIcons.search, size: 18),
              ),
            if (action != null) action!,
          ],
        ),
      );
    },
  );
}
