import 'dart:math' as math;

import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'desktop_theme.dart';

class WorkspacePage extends StatelessWidget {
  const WorkspacePage({
    super.key,
    required this.title,
    this.subtitle,
    this.action,
    this.controller,
    this.heading,
    this.tailCount = 0,
    this.tailBuilder,
    required this.children,
  }) : assert(tailCount == 0 || tailBuilder != null);
  final String title;
  final String? subtitle;
  final Widget? action, heading;
  final List<Widget> children;
  final int tailCount;
  final IndexedWidgetBuilder? tailBuilder;
  final ScrollController? controller;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final horizontal = math.max(
        box.maxWidth <= 650
            ? 15.0
            : MediaQuery.sizeOf(context).width <= 880
            ? 18.0
            : (MediaQuery.sizeOf(context).width * .032).clamp(20.0, 50.0),
        (box.maxWidth - 1190) / 2,
      );
      final header = <Widget>[
        heading ??
            WorkspaceHeading(title: title, subtitle: subtitle, action: action),
        const SizedBox(height: 22),
        ...children,
      ];
      return DefaultTextStyle(
        style: context.theme.typography.body.sm,
        child: ListView.custom(
          controller: controller,
          padding: EdgeInsets.fromLTRB(
            horizontal,
            box.maxWidth <= 650 ? 20 : 30,
            horizontal + (box.maxWidth > 650 ? 15 : 0),
            46,
          ),
          childrenDelegate: tailBuilder == null
              ? SliverChildListDelegate(header)
              : SliverChildBuilderDelegate(
                  (context, i) => i < header.length
                      ? header[i]
                      : tailBuilder!(context, i - header.length),
                  childCount: header.length + tailCount,
                ),
        ),
      );
    },
  );
}

class WorkspaceHeading extends StatelessWidget {
  const WorkspaceHeading({
    super.key,
    required this.title,
    this.subtitle,
    this.action,
  });
  final String title;
  final String? subtitle;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final identity = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          header: true,
          child: Text(title, style: context.desktopPageTitle),
        ),
        if (subtitle != null && subtitle!.isNotEmpty) ...[
          const SizedBox(height: 7),
          Text(
            subtitle!,
            style: context.theme.typography.body.sm.copyWith(
              color: context.theme.colors.mutedForeground,
              height: 1.5,
            ),
          ),
        ],
      ],
    );
    final control = action;
    if (control == null) return identity;
    return LayoutBuilder(
      builder: (context, box) {
        final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
        if (box.maxWidth < 390 * scale) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [identity, const SizedBox(height: 10), control],
          );
        }
        return Row(
          children: [
            Expanded(child: identity),
            const SizedBox(width: 12),
            Flexible(
              flex: 1,
              child: Align(alignment: Alignment.centerRight, child: control),
            ),
          ],
        );
      },
    );
  }
}

class WorkspaceCard extends StatelessWidget {
  const WorkspaceCard({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: FCard(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: child,
      ),
    ),
  );
}
