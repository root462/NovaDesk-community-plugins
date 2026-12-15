import 'package:flutter/widgets.dart';

/// Overlay.wrap dirties its entry on every widget update. Only the two panes
/// whose visibility changed (or panes with a new child) need that update.
class WorkspacePane extends StatefulWidget {
  const WorkspacePane({super.key, required this.active, required this.child});
  final bool active;
  final Widget child;
  @override
  State<WorkspacePane> createState() => _WorkspacePaneState();
}

class _WorkspacePaneState extends State<WorkspacePane> {
  Widget? _overlay;
  @override
  void didUpdateWidget(WorkspacePane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active != oldWidget.active || widget.child != oldWidget.child) {
      _overlay = null;
    }
  }

  @override
  Widget build(BuildContext context) => _overlay ??= Overlay.wrap(
    child: TickerMode(
      enabled: widget.active,
      child: WorkspaceVisibility(active: widget.active, child: widget.child),
    ),
  );
}

/// Navigating keeps drafts and operation owners mounted. Hidden panes mark
/// their snapshot dirty but never render intermediate updates.
class WorkspaceVisibility extends InheritedWidget {
  const WorkspaceVisibility({
    super.key,
    required this.active,
    required super.child,
  });
  final bool active;
  static bool of(BuildContext context) =>
      context
          .dependOnInheritedWidgetOfExactType<WorkspaceVisibility>()
          ?.active ??
      true;
  @override
  bool updateShouldNotify(WorkspaceVisibility oldWidget) =>
      active != oldWidget.active;
}

class WorkspaceBuilder extends StatefulWidget {
  const WorkspaceBuilder({
    super.key,
    this.listenable,
    required this.builder,
    this.selected = true,
  });
  final Listenable? listenable;
  final TransitionBuilder builder;
  final bool selected;
  @override
  State<WorkspaceBuilder> createState() => _WorkspaceBuilderState();
}

class _WorkspaceBuilderState extends State<WorkspaceBuilder> {
  Widget? _last;
  bool _visible = false;
  bool _dirty = true;

  void _changed() {
    if (_dirty) return;
    _dirty = true;
    if (_visible) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    widget.listenable?.addListener(_changed);
  }

  @override
  void didUpdateWidget(WorkspaceBuilder oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.listenable != oldWidget.listenable) {
      oldWidget.listenable?.removeListener(_changed);
      widget.listenable?.addListener(_changed);
    }
    _dirty = true;
  }

  @override
  void dispose() {
    widget.listenable?.removeListener(_changed);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _visible = widget.selected && WorkspaceVisibility.of(context);
    if (_dirty && _visible) {
      _dirty = false;
      _last = Builder(builder: (ctx) => widget.builder(ctx, null));
    }
    return _last ?? const SizedBox.shrink();
  }
}
