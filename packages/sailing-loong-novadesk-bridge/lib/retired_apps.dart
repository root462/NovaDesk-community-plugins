import 'dart:convert';
import 'dart:io';

import 'account_document_store.dart';
import 'plugin_credentials.dart';
import 'plugin_runtime.dart';

/// Explicit removals only. Unknown IDs and temporarily unloaded plugins must
/// survive downgrades, launch failures and incomplete catalog reads.
const retiredProviders = {
  'qoder',
  'qoder-cn',
  'astudio',
  'dumate',
  'wps-lingxi',
  'codely',
  'monkeycode',
  'monkeycode-global',
  'bailucode',
  'codearts',
  'quwork',
  'qiniu',
  'meoo',
};

bool retiredAccount(String key) =>
    retiredProviders.contains(key.split('#').first);

bool _retiredOwner(String key) {
  if (!key.startsWith('[')) return false;
  final owner = jsonDecode(key);
  return owner is List &&
      owner.isNotEmpty &&
      retiredProviders.contains(owner.first);
}

/// Run with the exclusive native lease, before account events or routing start.
/// Archive only the affected records first. Replaying a partial cleanup never
/// replaces a previous archive with empty data or reimports a signed-out grant.
Future<void> retireApps({
  required PluginRuntime runtime,
  required AccountDocumentStore facts,
  required AccountDocumentStore models,
  required AccountDocumentStore backup,
}) async {
  final accounts = await facts.read(), service = await models.read();
  final credentials = PluginCredentials(runtime);
  final native = await credentials.all();
  final retired = <String, dynamic>{};

  bool extract(Map? rows, String field, bool Function(String) matches) {
    if (rows == null) return false;
    final keys = rows.keys.cast<String>().where(matches).toList();
    if (keys.isEmpty) return false;
    retired[field] = {for (final k in keys) k: rows.remove(k)};
    return true;
  }

  for (final entry in (accounts.data['accounts'] as Map? ?? {}).entries) {
    final provider = entry.value['provider'];
    if ((retiredAccount(entry.key) || retiredProviders.contains(provider)) &&
        provider != entry.key.split('#').first) {
      throw const FormatException('Retired account identity mismatch');
    }
  }
  final factsChanged = [
    extract(accounts.data['accounts'], 'accounts', retiredAccount),
    extract(accounts.data['rewards'], 'rewards', _retiredOwner),
    extract(accounts.data['expiryHistory'], 'expiryHistory', _retiredOwner),
  ].contains(true);
  final grantsChanged = extract(
    service.data['grants'],
    'grants',
    retiredAccount,
  );
  if (grantsChanged) {
    final keys = (retired['grants'] as Map).values
        .map((g) => g['token'])
        .whereType<String>()
        .toSet();
    for (final g in (service.data['grants'] as Map).values) {
      keys.remove(g['token']);
    }
    (service.data['legacyKeys'] as List?)?.removeWhere(keys.contains);
  }

  final routing = service.data['routing'] as Map?;
  var changedRouting = false;
  if (routing != null) {
    for (final settings in [
      routing,
      routing['previous'],
      routing['legacy'],
    ].whereType<Map>()) {
      final apps = settings['applications'] as Map?;
      final published = settings['published'] as Map?;
      final order = settings['order'] as List?;
      const model = 'qiniu/conatus-free';
      if (apps?.keys.any(retiredProviders.contains) == true ||
          published?.containsKey(model) == true ||
          order?.contains(model) == true) {
        retired.putIfAbsent(
          'routing',
          () => {'settings': jsonDecode(jsonEncode(routing))},
        );
        apps?.removeWhere((k, _) => retiredProviders.contains(k));
        published?.remove(model);
        order?.removeWhere((id) => id == model);
        changedRouting = true;
      }
    }
  }
  // Keep managedGroups until NovaDesk confirms that the old groups are gone.
  final slots = native.keys.where(retiredAccount).toList();
  if (slots.isNotEmpty) retired['auth'] = {for (final k in slots) k: native[k]};
  if (retired.isEmpty) return;

  final original = await backup.read();
  final archive = original.data.putIfAbsent(
    'retiredApps',
    () => <String, dynamic>{},
  ) as Map;
  for (final entry in retired.entries) {
    final records =
        archive.putIfAbsent(entry.key, () => <String, dynamic>{}) as Map;
    for (final row in (entry.value as Map).entries) {
      records.putIfAbsent(row.key, () => row.value);
    }
  }
  await backup.write(original.revision, original.data);
  for (final key in slots) {
    await runtime.call('signOut', {
      'provider': key.split('#').first,
      'account': key,
    });
  }
  if (slots.isNotEmpty && (await credentials.all()).keys.any(retiredAccount)) {
    throw StateError('Retired account still signed in');
  }
  if (grantsChanged || changedRouting)
    await models.write(service.revision, service.data);
  if (factsChanged) await facts.write(accounts.revision, accounts.data);
}

/// Browser sessions live beside the native store. Move only previously owned
/// provider directories into the private backup, without following links.
Future<void> archiveRetiredProfiles(
  String runtimeRoot,
  String backupRoot,
) async {
  final root = Directory('$runtimeRoot/browser-accounts');
  if (await FileSystemEntity.type(root.path, followLinks: false) !=
      FileSystemEntityType.directory)
    return;
  Directory? destination;
  await for (final entry in root.list(followLinks: false)) {
    if (entry is! Directory) continue;
    final id = entry.uri.pathSegments.where((s) => s.isNotEmpty).last;
    if (!retiredProviders.contains(id)) continue;
    destination ??= await Directory(backupRoot).createTemp('browser-accounts-');
    await entry.rename('${destination.path}/$id');
  }
}
