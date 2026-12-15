/// Stable identity and presentation metadata, independent of sidebar ordering.
/// Native provider membership is declared once with each product entry.
class ManagedApp {
  const ManagedApp._(
    this.name,
    this.label,
    this.region,
    this.regionCode, {
    String? iconName,
    String? navigationLabel,
    this.nativeProviders = const {},
  }) : _iconName = iconName,
       navigationLabel = navigationLabel ?? label;
  static const zcode = ManagedApp._(
    'zcode',
    'ZCode',
    '智谱 BigModel',
    'CN',
    nativeProviders: {'zcode'},
  );
  static const minimaxCn = ManagedApp._(
    'minimaxCn',
    'MiniMax CN',
    '国内版',
    'CN',
    iconName: 'minimax',
    navigationLabel: 'MiniMax',
    nativeProviders: {'minimax-code'},
  );
  static const minimax = ManagedApp._(
    'minimax',
    'MiniMax',
    '海外版',
    'GL',
    nativeProviders: {'minimax-code-global'},
  );
  static const workbuddy = ManagedApp._(
    'workbuddy',
    'WorkBuddy',
    '国内版',
    'CN',
    nativeProviders: {'workbuddy'},
  );
  static const traeCn = ManagedApp._(
    'traeCn',
    'TRAE CN',
    '国内版',
    'CN',
    iconName: 'trae',
    navigationLabel: 'TRAE',
    nativeProviders: {'trae-cn'},
  );
  static const loomy = ManagedApp._(
    'loomy',
    'Loomy',
    '国内版',
    'CN',
    nativeProviders: {'loomy'},
  );
  static const codex = ManagedApp._('codex', 'Codex', '官方账号', 'GL');
  static const cloudflare = ManagedApp._(
    'cloudflare',
    'Cloudflare Workers AI',
    '全球',
    'GL',
    navigationLabel: 'Workers AI',
    nativeProviders: {'cloudflare-workers-ai'},
  );
  static const inkstone = ManagedApp._(
    'inkstone',
    '书生·端砚',
    '国内版',
    'CN',
    nativeProviders: {'intern-inkstone'},
  );
  static final values = List<ManagedApp>.unmodifiable([
    zcode,
    minimaxCn,
    minimax,
    workbuddy,
    traeCn,
    loomy,
    codex,
    cloudflare,
    inkstone,
  ]);
  static ManagedApp? forProvider(String provider) =>
      values.where((app) => app.nativeProviders.contains(provider)).firstOrNull;

  final String name, label, navigationLabel, region, regionCode;
  final Set<String> nativeProviders;
  final String? _iconName;
  String get iconAsset => 'assets/app_icons/${_iconName ?? name}.png';
  int get index => values.indexOf(this);
}
