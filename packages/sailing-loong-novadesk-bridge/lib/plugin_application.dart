import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';

import 'managed_app.dart';
import 'novadesk_usage.dart';
import 'model_connection.dart';
import 'native_account_document_store.dart';
import 'native_legacy_sources.dart';
import 'native_zcode_activity.dart';
import 'pinned_bun.dart';
import 'plugin_accounts.dart';
import 'plugin_installation.dart';
import 'plugin_migration.dart';
import 'retired_apps.dart';
import 'plugin_model_service.dart';
import 'model_directory_updates.dart';
import 'plugin_rewards.dart';
import 'plugin_runtime.dart';
import 'plugin_zcode_rewards.dart';
import 'staged_inkstone_key.dart';
import 'workbuddy_plugin_features.dart';
import 'workbuddy_desktop_flutter.dart';
import 'zcode_api.dart';

/// Product entries select native providers; their protocols stay in the pinned
/// packages. Codex's official desktop account owner remains independent.
Set<String> providersForApp(ManagedApp app) => app.nativeProviders;

class PluginApplication {
  PluginApplication._(
    this.installation,
    this.runtime,
    this.accounts,
    this.models,
    this.rewards,
    this.connection,
    this.usage,
    this.directory,
  );
  final PluginInstallation installation;
  final PluginRuntime runtime;
  final PluginAccounts accounts;
  final PluginModelService models;
  final PluginRewards rewards;
  final ModelConnection connection;
  final NovaDeskUsage usage;
  final ModelDirectoryUpdates directory;
  String get bridgePath => installation.bridgePath;

  static Future<PluginApplication> start({required String language}) async {
    final root = await NativeAccountDocumentStore('PluginRuntime')
        .privateDirectory();
    final installation = await PluginInstallation.prepare(root, (name) async {
      final bytes = await rootBundle.load(name);
      return bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes);
    });
    await installation.publishBridge();
    final cache = Platform.isMacOS
        ? '${Platform.environment['HOME']}/Library/Caches/LoongPass/native-plugin-runtime'
        : '${Platform.environment['LOCALAPPDATA']}/LoongPass/NativePluginRuntime';
    final bun = await PinnedBun.prepare(
      cache,
      Map<String, dynamic>.from(installation.manifest['bun']),
    );
    final runtime = await PluginRuntime.start(
      executable: bun,
      hostPath: installation.hostPath,
      launcherPath: installation.launcherPath,
      directory: root,
      plugins: installation.plugins,
    );
    final directory = ModelDirectoryUpdates(
      File('$root/model-directory-v1.json'),
    );
    PluginAccounts? accounts;
    PluginModelService? models;
    PluginRewards? rewards;
    try {
      final sources = nativeLegacySources();
      final facts = NativeAccountDocumentStore('PluginAccounts');
      final backup = NativeAccountDocumentStore('PluginMigration');
      final modelStore = NativeAccountDocumentStore('ModelService');
      await PluginMigration(
        runtime: runtime,
        directory: root,
        backup: backup,
        facts: facts,
        retireSources: sources.retire,
      ).run(sources.read);
      await retireApps(
        runtime: runtime,
        facts: facts,
        models: modelStore,
        backup: backup,
      );
      await archiveRetiredProfiles(root, await backup.privateDirectory());
      accounts = PluginAccounts(
        runtime: runtime,
        directory: root,
        store: facts,
        readLocalZcodeDevice: installedZcodeDevice,
        enabledProviders: ManagedApp.values
            .expand((a) => a.nativeProviders)
            .toSet(),
      );
      await accounts.start();
      await directory.start();
      models = PluginModelService(
        accounts: accounts,
        store: modelStore,
        directory: directory,
      );
      await models.start();
      rewards = PluginRewards(
        accounts,
        zcode: PluginZcodeRewards(
          accounts,
          contextFor: (account, auth) async {
            final context = await runtime.call('rewardContext', {
              'provider': account.provider,
              'account': account.key,
            });
            if (context is! Map) throw const ZcodeFailure('device_required');
            return nativeZcodeActivityContext(
              Map<String, dynamic>.from(context),
              language,
            );
          },
        ),
      );
      await rewards.start();
      unawaited(importInkstoneKey(root, accounts));
      return PluginApplication._(
        installation,
        runtime,
        accounts,
        models,
        rewards,
        ModelConnection(models, installation.bridgePath)..start(),
        NovaDeskUsage(directory: () => directory.value)..start(),
        directory,
      );
    } catch (_) {
      await rewards?.close();
      await models?.close();
      directory.dispose();
      await accounts?.close();
      await runtime.close();
      rethrow;
    }
  }

  Future<String> activateWorkBuddy(String key) =>
      WorkBuddyPluginFeatures(accounts)
          .activate(key, apply: WorkBuddyDesktopFlutter.activate);
  Future<void> close() async {
    usage.dispose();
    connection.dispose();
    await rewards.close();
    await models.close();
    directory.dispose();
    await accounts.close();
    await runtime.close();
  }
}
