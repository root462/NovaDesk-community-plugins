import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show Tooltip, TooltipState;

/// Shares one tooltip between the control and its independently tappable icon.
class RewardNotice extends StatefulWidget {
  const RewardNotice({
    super.key,
    required this.builder,
    this.noticeLabel = label,
    this.noticeMessage = message,
  });
  static const message = '有概率被封号或限制使用，使用者自行承担责任。';
  static const label = '注意，辅助签到风险';
  final String noticeLabel, noticeMessage;
  final Widget Function(Widget icon) builder;

  @override
  State<RewardNotice> createState() => _RewardNoticeState();
}

class _RewardNoticeState extends State<RewardNotice> {
  final _tooltip = GlobalKey<TooltipState>();
  void _showNotice() => _tooltip.currentState?.ensureTooltipVisible();

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      key: _tooltip,
      message: widget.noticeMessage,
      excludeFromSemantics: true,
      waitDuration: const Duration(milliseconds: 180),
      child: Focus(
        canRequestFocus: false,
        onFocusChange: (focused) {
          if (focused) _showNotice();
        },
        child: widget.builder(
          FTappable.static(
            semanticsLabel: widget.noticeLabel,
            semanticsHint: widget.noticeMessage,
            excludeSemantics: true,
            focusedOutlineStyle: context.theme.style.focusedOutlineStyle,
            onPress: _showNotice,
            child: const Padding(
              padding: EdgeInsets.all(2),
              child: Icon(FLucideIcons.triangleAlert, size: 14),
            ),
          ),
        ),
      ),
    );
  }
}
