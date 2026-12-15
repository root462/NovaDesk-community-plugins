import 'official_model_directory.dart';

/// Official API IDs are the stable keys of the model view. Channel IDs remain
/// on each binding and are the only IDs sent to the supplier host.
/// Sources checked 2026-11-15:
/// api-docs.deepseek.com/quick_start/pricing/
/// platform.minimax.io/docs/api-reference/text-anthropic-api
/// platform.minimax.io/docs/release-notes/models
/// docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash
/// docs.bigmodel.cn/cn/guide/models/text/glm-5.1 (checked 2026-11-16)
/// docs.bigmodel.cn/cn/guide/models/text/glm-5
/// docs.bigmodel.cn/cn/guide/models/text/glm-4.7
/// docs.bigmodel.cn/cn/guide/models/text/glm-4.6
/// help.aliyun.com/zh/model-studio/newly-released-models
/// platform.kimi.com/docs/models
/// platform.claude.com/docs/en/about-claude/model-deprecations
/// developers.openai.com/api/docs/models/all
/// aistudio.google.com/docs/models
const _originalOfficialModels = [
  'deepseek-flash',
  'deepseek-v4-pro',
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-fable-5',
  'claude-mythos-5-2',
  'claude-mythos-5-1',
  'claude-mythos-5',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-opus-4-8',
  'claude-opus-4-7',
  'claude-opus-4-6',
  'claude-opus-4-5',
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-sonnet-4-6',
  'claude-sonnet-4-5',
  'claude-haiku-5-5',
  'claude-haiku-4-5',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-6-luna',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-5.6-luna',
  'gpt-5.5',
  'gpt-5.5-pro',
  'gpt-5.4',
  'gpt-5.4-pro',
  'gpt-5.4-mini',
  'gpt-5.4-nano',
  'gpt-5.3-codex',
  'gpt-5.3-codex-spark',
  'gpt-5.2',
  'gpt-5.2-codex',
  'gpt-5.1',
  'gpt-5.1-codex',
  'gpt-5.1-codex-max',
  'gpt-5.1-codex-mini',
  'gpt-5',
  'gpt-5-mini',
  'gpt-5-nano',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-4o',
  'gpt-4o-mini',
  'o3',
  'o3-mini',
  'o4-mini',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3-pro-preview',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'MiniMax-M3',
  'MiniMax-M3.1-Flash',
  'MiniMax-M2.7',
  'MiniMax-M2.7-highspeed',
  'MiniMax-M2.5',
  'MiniMax-M2.5-highspeed',
  'MiniMax-M2.1',
  'MiniMax-M2',
  'kimi-k3',
  'kimi-k3.1-pro',
  'kimi-k3.1-pro-highspeed',
  'kimi-k2.7-code',
  'kimi-k2.7-code-highspeed',
  'kimi-k2.6',
  'kimi-k2.5',
  'glm-5.3',
  'glm-5.3-flash',
  'glm-5.3-flashx',
  'glm-5.3-flashx-legal',
  'glm-5.2',
  'glm-5-turbo',
  'qwen3.8-max',
  'qwen3.8-flash',
  'qwen3.7-max',
  'qwen3.7-plus',
  'qwen3.7-flash',
  'qwen3.6-plus',
  'qwen3.5-plus',
];

String _key(String value) =>
    value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');
// Freeze the inventories used to key the two previous routing formats.
final _legacyOfficialByKey = {
  for (final id in _originalOfficialModels) _key(id): id,
};
final _previousOfficialByKey = {
  ..._legacyOfficialByKey,
  for (final id in ['glm-5.1', 'glm-5', 'glm-4.7', 'glm-4.6']) _key(id): id,
};

// IDs documented by the pinned supplier packages. They are scoped because a
// provider's opaque alias says nothing about an identically named other one.
const _previousQoderAliases = {
  'dfmodel': 'deepseek-flash',
  'dmodel': 'deepseek-v4-pro',
  'qmodel_38max': 'qwen3.8-max',
  'qfmodel': 'qwen3.8-flash',
  'qmodel_latest': 'qwen3.7-max',
  'qmodel': 'qwen3.7-plus',
};
const _deepseekFlashAliases = {
  'deepseek-v4-flash',
  'deepseek-v4.1-flash',
  'deepseek-v4-flash-0731',
  'deepseek-v4.1-flash-1017',
  'deepseek-v4-flash-1017',
  'deepseek-v4-1-flash-261017',
  'deepseek-v4-flash-vision-exp',
  'deepseek-flash-1017',
};

const _previousAliases = {
  'deepseek-v4-pro-0813': 'deepseek-v4-pro',
  'minimax-m3.1-flash-preview': 'MiniMax-M3.1-Flash',
  'qwen3.8-max-0902': 'qwen3.8-max',
  'qwen3.8-max-2026-09-02': 'qwen3.8-max',
  'claude-opus-4-5-20251101': 'claude-opus-4-5',
  'claude-sonnet-4-5-20250929': 'claude-sonnet-4-5',
  'claude-haiku-4-5-20251001': 'claude-haiku-4-5',
  'gemini-3.1-pro': 'gemini-3.1-pro-preview',
  'gemini-3-pro': 'gemini-3-pro-preview',
  'gemini-3-flash': 'gemini-3-flash-preview',
};

String _withoutTraeMode(String id) =>
    id.replaceFirst(RegExp(r'(?:-auto)?-max$|-auto$'), '');

String? _traeModel(String id, String name, OfficialModelDirectory directory) {
  String? resolve(String value) => directory.resolve(value, provider: 'trae');
  final label = name.replaceFirst(RegExp(r'\s+\(max\)$'), '');
  // TRAE reuses Seed slots; its live label identifies the current generation.
  if (id.startsWith('doubao-') || id == 'doubao_1_6') {
    final seed = label.startsWith('seed-') ? 'doubao-$label' : label;
    final official = resolve(seed);
    if (official != null) return official;
  }
  return resolve(id) ?? resolve(_withoutTraeMode(id)) ?? resolve(label);
}

final _preview = RegExp(
  r'(?:^|[-._ /])preview(?:$|[-._ /])',
  caseSensitive: false,
);

String _catalogId(Map<String, dynamic> model) {
  final id = model['id'] as String? ?? '';
  final wire = model['apiId'];
  return wire is String && _preview.hasMatch(wire) && !_preview.hasMatch(id)
      ? wire
      : id;
}

// A verified alias may explicitly supersede a Preview ID. A channel's
// cosmetic rename alone cannot turn a preview request into a stable release.
String _catalogLabel(Map<String, dynamic> model, String id) {
  final name = (model['name'] as String? ?? '').trim();
  return _preview.hasMatch(id) && !_preview.hasMatch(name) ? '' : name;
}

String? officialModelId(
  String provider,
  Map<String, dynamic> model, {
  OfficialModelDirectory? directory,
}) {
  final catalog = directory ?? OfficialModelDirectory.bundled;
  final channel = provider.replaceFirst(RegExp(r'-(cn|global)$'), '');
  String? resolve(String value) => catalog.resolve(value, provider: channel);
  final id = _catalogId(model)
      .trim()
      .toLowerCase()
      .replaceFirst(RegExp(r'@\d+[km]$'), '');
  // A repurposed request slot needs both the signed regional mapping and the
  // live release name. Historical preview labels stay with their own model.
  final wire = model['apiId'];
  if (wire is String && wire.toLowerCase() == id) {
    final label = (model['name'] as String? ?? '').trim().toLowerCase();
    final release = catalog.channelRelease(
      provider,
      channel == 'trae' ? _withoutTraeMode(id) : id,
      channel == 'trae'
          ? label.replaceFirst(RegExp(r'\s+\(max\)$'), '')
          : label,
    );
    if (release != null) return release;
  }
  final name = _catalogLabel(model, id).toLowerCase();
  return switch (channel) {
    'trae' => _traeModel(id, name, catalog),
    'qoder' =>
      resolve(id) ??
          resolve(name) ??
          (id != 'qmodel_latest' && (name.isEmpty || name == id)
              ? _previousQoderAliases[id]
              : null),
    'workbuddy' =>
      resolve(
            id
                .replaceFirst(RegExp(r'-sg$'), '')
                .replaceFirst(RegExp(r'-1m$'), ''),
          ) ??
          resolve(name),
    'zcode' =>
      resolve(id.replaceFirst(RegExp(r'-trial$'), '')) ?? resolve(name),
    'loomy' => resolve(id) ?? resolve(name.split(' (').first),
    _ => resolve(id) ?? resolve(name),
  };
}

String? officialModelIdForPreviousKey(
  String id, {
  OfficialModelDirectory? directory,
}) => (directory ?? OfficialModelDirectory.bundled).resolve(
  id.replaceFirst(RegExp(r'-\(max\)$'), ''),
);

String legacyModelId(String provider, Map<String, dynamic> model) =>
    _previousOfficialModelId(provider, model, legacy: true) ??
    '$provider/${model['id']}';

String previousModelId(String provider, Map<String, dynamic> model) =>
    _previousOfficialModelId(provider, model, legacy: false) ??
    unverifiedModelId(model, historical: true);

String? _previousOfficialModelId(
  String provider,
  Map<String, dynamic> model, {
  required bool legacy,
}) {
  if (!legacy) provider = provider.replaceFirst(RegExp(r'-(cn|global)$'), '');
  final names = legacy ? _legacyOfficialByKey : _previousOfficialByKey;
  final native = (model['id'] as String? ?? '').toLowerCase();
  final channel = provider == 'qoder' ? _previousQoderAliases[native] : null;
  if (channel != null) return channel;
  var id = native;
  if (provider == 'zcode') id = id.replaceFirst(RegExp(r'-trial$'), '');
  if (provider == 'workbuddy') id = id.replaceFirst(RegExp(r'-sg$'), '');
  // TRAE's -max and WorkBuddy's -1m are source context modes. The
  // unmodified binding retains their limits and supplier API identity.
  if (provider == 'trae' && id.endsWith('-max')) {
    final base = _previousOfficialModelId(provider, {
      'id': id.substring(0, id.length - 4),
    }, legacy: legacy);
    if (base != null) return base;
  }
  if (provider == 'workbuddy' && id.endsWith('-1m'))
    id = id.substring(0, id.length - 3);
  if (_deepseekFlashAliases.contains(id)) return 'deepseek-flash';
  final exact = _previousAliases[id] ?? names[_key(id)];
  if (exact != null) return exact;
  // Only a complete, known name is accepted. Dates and arbitrary suffixes
  // cannot silently turn an unknown model into a known model.
  final name = model['name'];
  return name is String ? names[_key(name)] : null;
}

/// A supplier's complete display name groups its accounts even when the
/// underlying official API model has not been identified. Native IDs remain
/// on the bindings, and this fallback never claims an official model mapping.
String unverifiedModelId(
  Map<String, dynamic> model, {
  bool historical = false,
}) {
  final native = historical ? model['id'] as String : _catalogId(model);
  final name = historical
      ? (model['name'] as String? ?? '').trim()
      : _catalogLabel(model, native);
  final id = Uri.encodeComponent(
    (name.isEmpty ? native : name).trim().toLowerCase().replaceAll(
      RegExp(r'\s+'),
      '-',
    ),
  );
  return id == 'auto' ? 'model-auto' : id;
}
