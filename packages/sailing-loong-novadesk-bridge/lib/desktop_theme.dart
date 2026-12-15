import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

@immutable
class DesktopPalette {
  const DesktopPalette._({
    required this.brand,
    required this.brandForeground,
    required this.selected,
    required this.selectedForeground,
    required this.sidebar,
    required this.warning,
    required this.warningSurface,
  });

  final Color brand, brandForeground, selected, selectedForeground, sidebar;
  final Color warning, warningSurface;

  static DesktopPalette of(Brightness brightness) =>
      brightness == Brightness.dark ? dark : light;

  static const light = DesktopPalette._(
    brand: Color(0xff2658d9),
    brandForeground: Color(0xffffffff),
    selected: Color(0xffeaf0ff),
    selectedForeground: Color(0xff2658d9),
    sidebar: Color(0xfff4f6f9),
    warning: Color(0xff865115),
    warningSurface: Color(0xfffcf2e0),
  );
  static const dark = DesktopPalette._(
    brand: Color(0xff9ab6ff),
    brandForeground: Color(0xff111214),
    selected: Color(0xff273653),
    selectedForeground: Color(0xffb0c6ff),
    sidebar: Color(0xff141922),
    warning: Color(0xffefc48a),
    warningSurface: Color(0xff352d1e),
  );
}

extension DesktopDesign on BuildContext {
  DesktopPalette get desktopPalette =>
      DesktopPalette.of(theme.colors.brightness);

  double get desktopGutter {
    final width = MediaQuery.sizeOf(this).width;
    return width <= 410
        ? 14
        : width <= 864
        ? 19
        : (width * .03).clamp(18.0, 46.0);
  }

  TextStyle get desktopPageTitle => theme.typography.display.xl3.copyWith(
    color: theme.colors.foreground,
    fontSize: (MediaQuery.sizeOf(this).width * .031).clamp(25.0, 37.0),
    fontWeight: FontWeight.w700,
    letterSpacing: -1.1,
    height: 1.19,
  );

  FTabsStyleDelta get desktopTabStyle => FTabsStyleDelta.delta(
    decoration: DecorationDelta.value(
      BoxDecoration(
        border: Border(bottom: BorderSide(color: theme.colors.border)),
      ),
    ),
    indicatorDecoration: DecorationDelta.value(
      BoxDecoration(
        border: Border(
          bottom: BorderSide(color: desktopPalette.brand, width: 2),
        ),
      ),
    ),
    padding: const EdgeInsetsGeometryDelta.value(EdgeInsets.zero),
    indicatorSize: FTabBarIndicatorSize.label,
    spacing: 18,
  );
}
