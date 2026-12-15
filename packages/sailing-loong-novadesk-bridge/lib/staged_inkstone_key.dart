import 'dart:io';

import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_sign_in.dart';

/// Explicit, private handoff of a one-time key. The native sign-in owner
/// verifies model access and stores the credential, just like manual entry.
/// This never changes a model grant or an existing account.
Future<void> importInkstoneKey(String root, PluginAccounts accounts) async {
  if (!Platform.isMacOS) return;
  final provider = ManagedApp.inkstone.nativeProviders.single;
  final folder = Directory('${Directory(root).parent.path}/ProviderImports');
  final file = File('${folder.path}/inkstone.key');
  try {
    await consumePrivateKey(file, (key) async {
      final credentials = await accounts.credentials.all();
      if (credentials.keys.any((id) => id.split('#').first == provider)) {
        return false;
      }
      final signIn = PluginSignIn(
        accounts.runtime,
        onSaved: accounts.authorizationSaved,
      );
      final id = await signIn.apiKey(provider, 0, {'apiKey': key}, '');
      final saved = await accounts.credentials.account(id);
      return saved['type'] == 'api' && saved['key'] == key;
    });
  } on Exception {
    // A failed handoff must leave the original available for manual sign-in.
  } on StateError {
    // Shutdown or a concurrent registration won the race.
  }
}

Future<void> consumePrivateKey(
  File file,
  Future<bool> Function(String key) save,
) async {
  Future<bool> private(
    FileSystemEntity entity,
    FileSystemEntityType type,
  ) async =>
      await FileSystemEntity.type(entity.path, followLinks: false) == type &&
      (await entity.stat()).mode & 0x3f == 0;
  Future<String?> read() async {
    if (!await private(file.parent, FileSystemEntityType.directory) ||
        !await private(file, FileSystemEntityType.file) ||
        await file.length() > 4096)
      return null;
    final key = (await file.readAsString()).trim();
    return RegExp(r'^sk-[!-~]+$').hasMatch(key) ? key : null;
  }

  final key = await read();
  if (key != null && await save(key) && await read() == key) {
    await file.delete();
  }
}
