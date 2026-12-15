import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'desktop_theme.dart';
import 'workspace_controls.dart';

class WorkspaceMarker extends StatelessWidget {
  const WorkspaceMarker(this.icon, {super.key});
  final IconData icon;
  @override
  Widget build(BuildContext context) => Container(
    width: 30,
    height: 30,
    alignment: Alignment.center,
    decoration: BoxDecoration(
      color: context.desktopPalette.selected,
      borderRadius: BorderRadius.circular(7),
    ),
    child: Icon(icon, color: context.desktopPalette.brand, size: 16),
  );
}

class WorkspacePill extends StatelessWidget {
  const WorkspacePill(this.text, {super.key, this.good});
  final String text;
  final bool? good;
  @override
  Widget build(BuildContext context) {
    final dark = context.theme.colors.brightness == Brightness.dark;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(5),
        color: good == null
            ? context.theme.colors.muted
            : good!
            ? Color(dark ? 0xff193c31 : 0xffeaf6ef)
            : context.desktopPalette.warningSurface,
      ),
      child: Text(
        text,
        style: context.theme.typography.body.xs.copyWith(
          fontSize: 11,
          color: good == null
              ? context.theme.colors.mutedForeground
              : good!
              ? Color(dark ? 0xff93d9b8 : 0xff176446)
              : context.desktopPalette.warning,
        ),
      ),
    );
  }
}

class WorkspaceList extends StatelessWidget {
  const WorkspaceList(this.rows, {super.key, this.title});
  final List<Widget> rows;
  final String? title;
  @override
  Widget build(BuildContext context) => Container(
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(
      color: context.theme.colors.background,
      borderRadius: BorderRadius.circular(10),
      border: Border.all(color: context.theme.colors.border),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (title != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
            child: Text(
              title!,
              style: context.theme.typography.display.sm.copyWith(
                fontSize: 16,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        for (final (i, row) in rows.indexed) ...[
          if (i > 0 || title != null)
            Container(height: 1, color: context.theme.colors.border),
          row,
        ],
      ],
    ),
  );
}

class WorkspaceRow extends StatelessWidget {
  const WorkspaceRow(
    this.title, {
    super.key,
    this.subtitle,
    this.marker,
    this.end,
    this.open,
    this.openKey,
  });
  final String title;
  final String? subtitle;
  final Widget? marker, end;
  final VoidCallback? open;
  final Key? openKey;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final content = Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (marker != null) ...[marker!, const SizedBox(width: 10)],
          Flexible(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: context.theme.typography.body.sm.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (subtitle != null)
                  Text(
                    subtitle!,
                    style: context.theme.typography.body.xs.copyWith(
                      fontSize: 12,
                      color: context.theme.colors.mutedForeground,
                    ),
                  ),
              ],
            ),
          ),
        ],
      );
      final lead = open == null
          ? content
          : Semantics(
              button: true,
              child: FTappable(
                key: openKey,
                onPress: open,
                builder: (_, _, _) => content,
              ),
            );
      return Container(
        constraints: const BoxConstraints(minHeight: 59),
        padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 14),
        child: box.maxWidth < 310
            ? Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [lead, if (end != null) end!],
              )
            : Row(
                children: [
                  Expanded(child: lead),
                  if (end != null) ...[
                    const SizedBox(width: 8),
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: (box.maxWidth - 36) * .62,
                      ),
                      child: end!,
                    ),
                  ],
                ],
              ),
      );
    },
  );
}

class WorkspaceSectionTitle extends StatelessWidget {
  const WorkspaceSectionTitle(
    this.title, {
    super.key,
    this.action,
    this.onAction,
  });
  final String title;
  final String? action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 20, bottom: 10),
    child: Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: context.theme.typography.display.sm.copyWith(
              fontSize: 17,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        if (action != null)
          Flexible(
            child: Align(
              alignment: Alignment.centerRight,
              child: WorkspaceAction(action!, onAction, link: true),
            ),
          ),
      ],
    ),
  );
}

class WorkspaceFigures extends StatelessWidget {
  const WorkspaceFigures(this.figures, {super.key});
  final List<(String, String)> figures;
  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 15),
    decoration: BoxDecoration(
      color: context.theme.colors.muted,
      border: Border.all(color: context.theme.colors.border),
      borderRadius: BorderRadius.circular(9),
    ),
    child: Wrap(
      spacing: 24,
      runSpacing: 10,
      children: [
        for (final f in figures)
          Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                f.$1,
                style: context.theme.typography.body.xs.copyWith(
                  fontSize: 12,
                  color: context.theme.colors.mutedForeground,
                ),
              ),
              Text(
                f.$2,
                style: context.theme.typography.display.md.copyWith(
                  fontSize: 23,
                  height: 1.3,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -.8,
                ),
              ),
            ],
          ),
      ],
    ),
  );
}
