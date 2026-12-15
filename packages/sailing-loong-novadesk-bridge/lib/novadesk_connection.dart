import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as path;

import 'plugin_model_catalog.dart';
import 'novadesk_model_routing.dart';
import 'retired_apps.dart';

class NovaDeskCommandFailure implements Exception {
  const NovaDeskCommandFailure({this.missingGroup = false});
  final bool missingGroup;
  @override
  String toString() => 'NovaDesk command failed';
}

/// Native observations only. Saved account IDs do not certify inference.
class NovaDeskInspection {
  const NovaDeskInspection({
    required this.executableFound,
    this.gatewayReady,
    this.accountIds,
  });
  final bool executableFound;
  final bool? gatewayReady;
  final Set<String>? accountIds;
}

/// Uses NovaDesk's supported installation and authorization commands. Secrets
/// travel on stdin, never shell commands, process arguments or diagnostics.
class NovaDeskConnection {
  NovaDeskConnection({
    Future<String> Function(List<String>, {String? input})? run,
    Future<List<Map<String, dynamic>>> Function()? readProviders,
    Future<String> Function()? locateExecutable,
  }) : _command = run,
       _readProviders = readProviders,
       _locateExecutable = locateExecutable;
  final Future<String> Function(List<String>, {String? input})? _command;
  final Future<List<Map<String, dynamic>>> Function()? _readProviders;
  final Future<String> Function()? _locateExecutable;

  /// Explicit diagnostic using the official client and one selected native source.
  Future<bool> testClaudeSource(PluginModelBinding source) async {
    await localGateway();
    final args = [
      'claude',
      'run',
      '--bare',
      '--no-session-persistence',
      '--tools',
      '',
      '--strict-mcp-config',
      '--max-turns',
      '1',
      '--model',
      'loongpass/${source.exportedId}',
      '--output-format',
      'text',
      '-p',
      'Reply with only LOONGPASS_OK.',
    ];
    final command = _command;
    if (command != null) return (await command(args)).trim() == 'LOONGPASS_OK';
    final dir = await Directory.systemTemp.createTemp('loongpass-client-');
    try {
      final output = await _run(
        await _executable(),
        args,
        workingDirectory: dir.path,
      );
      return output.trim() == 'LOONGPASS_OK';
    } finally {
      await dir.delete(recursive: true);
    }
  }

  /// Discover the serving gateway, including a custom port or portable install.
  Future<Uri> localGateway() async {
    const args = ['status', '--json'];
    final output = _command == null
        ? await _run(
            await _executable(),
            args,
            timeout: const Duration(seconds: 8),
          )
        : await _command(args);
    final data = jsonDecode(output);
    if (data is! Map || data['running'] != true || data['url'] is! String) {
      throw const FormatException('NovaDesk gateway unavailable');
    }
    final uri = Uri.parse(data['url']);
    final ip = InternetAddress.tryParse(uri.host);
    if (uri.scheme != 'http' ||
        uri.userInfo.isNotEmpty ||
        !(ip?.isLoopback == true || uri.host == 'localhost')) {
      throw const FormatException('Expected local NovaDesk gateway');
    }
    return uri;
  }

  /// Explicit diagnostics use native commands; no vendor request is sent here.
  Future<NovaDeskInspection> inspect() async {
    String? executable;
    if (_command == null) {
      try {
        executable = await _executable();
      } catch (_) {
        return const NovaDeskInspection(executableFound: false);
      }
    }
    final command =
        _command ??
        (List<String> args, {String? input}) => _run(
          executable!,
          args,
          input: input,
          // Native plugin load and model-list hooks each have their own
          // 20-second budget. Let that bounded fallback finish before ours.
          timeout: args.first == 'healthcheck'
              ? const Duration(seconds: 10)
              : const Duration(minutes: 2),
        );
    var gatewayReady = false;
    Set<String>? accountIds;
    try {
      await command(['healthcheck']);
      gatewayReady = true;
    } catch (_) {}
    try {
      accountIds = _accountIds(await command(['plugin', 'list', '--json']));
    } catch (_) {}
    return NovaDeskInspection(
      executableFound: true,
      gatewayReady: gatewayReady,
      accountIds: accountIds == null ? null : Set.unmodifiable(accountIds),
    );
  }

  static Set<String> _accountIds(String output) {
    final value = jsonDecode(output);
    // NovaDesk returns [] (rather than an object) with no installed plugins.
    if (value is List && value.isEmpty) return {};
    if (value is! Map || value['providers'] is! List)
      throw const FormatException('Unknown NovaDesk plugin list');
    final providers = value['providers'] as List;
    if (providers.any((p) => p is! Map || p['id'] is! String))
      throw const FormatException('Unknown NovaDesk provider');
    final own = providers.where((p) => p['id'] == 'loongpass').firstOrNull;
    if (own == null) return {};
    // Native keepUnloaded retains cached provider/account rows when a plugin
    // is disabled or fails to load. Only its current owner can certify them.
    final spec = own['spec'];
    final installed = (value['plugins'] as List?)
        ?.whereType<Map>()
        .where((p) => p['spec'] == spec)
        .firstOrNull;
    final loaded = (value['loaded'] as List?)
        ?.whereType<Map>()
        .where((p) => p['spec'] == spec)
        .firstOrNull;
    if (spec is! String ||
        spec.isEmpty ||
        installed == null ||
        !{null, false}.contains(installed['off']) ||
        loaded == null ||
        !{null, ''}.contains(loaded['error']) ||
        loaded['provides'] is! List ||
        !(loaded['provides'] as List).contains('loongpass') ||
        (loaded['servedBy'] != null &&
            (loaded['servedBy'] is! Map ||
                !{null, spec}.contains(loaded['servedBy']['loongpass']))))
      throw const FormatException('Current LoongPass plugin not confirmed');
    final accounts = own['accounts'];
    if (accounts == null && own['signedIn'] == false) return {};
    if (accounts is! List ||
        accounts.any(
          (a) =>
              a is! Map ||
              a['accountId'] is! String ||
              (a['accountId'] as String).isEmpty,
        ))
      throw const FormatException('Unknown NovaDesk accounts');
    return {for (final a in accounts) a['accountId'] as String};
  }

  static List<String> _installedSpecs(String output) {
    final value = jsonDecode(output);
    if (value is List && value.isEmpty) return [];
    if (value is! Map || value['plugins'] is! List)
      throw const FormatException('Unknown NovaDesk plugin list');
    final plugins = value['plugins'] as List;
    if (plugins.any((p) => p is! Map || p['spec'] is! String))
      throw const FormatException('Unknown NovaDesk plugin source');
    return [for (final p in plugins) p['spec'] as String];
  }

  /// A saved grant on this loaded bridge proves an earlier explicit connection.
  /// New installations and disabled or superseded plugins do not opt in.
  Future<bool> hasSavedConnection(
    String bridgePath,
    List<PluginModelGrant> grants,
  ) async {
    if (grants.isEmpty) return false;
    bridgePath = path.normalize(path.absolute(bridgePath));
    final output =
        await (_command ??
            (List<String> args, {String? input}) async => _run(
              await _executable(),
              args,
              input: input,
            ))(['plugin', 'list', '--json']);
    try {
      final saved = _accountIds(output);
      final matching = grants
          .where((g) => saved.contains(g.account.key))
          .toList();
      if (matching.isEmpty) return false;
      _verifyGrants(output, bridgePath, matching);
      return true;
    } on FormatException {
      return false;
    } on StateError {
      return false;
    }
  }

  static Set<String> _verifyGrants(
    String output,
    String bridgePath,
    List<PluginModelGrant> selected,
  ) {
    final saved = _accountIds(output);
    final value = jsonDecode(output);
    final own = (value['providers'] as List)
        .whereType<Map>()
        .where((p) => p['id'] == 'loongpass')
        .firstOrNull;
    final spec = own?['spec'];
    // NovaDesk cleans directory paths, including Windows separators. Compare
    // normalized directory URIs rather than the original argument spelling.
    if (spec is! String ||
        Directory(spec).absolute.uri.normalizePath() !=
            Directory(bridgePath).absolute.uri.normalizePath() ||
        selected.any((g) => !saved.contains(g.account.key)))
      throw StateError(
        'NovaDesk did not retain every account on the bundled bridge',
      );
    return saved;
  }

  /// Local paths are distinct registrations in NovaDesk. Only this package's own
  /// npm/GitHub distributions can be retired; other providers and paths stay put.
  static Future<List<String>> _distributionSpecs(
    List<String> installed,
    String bridgePath,
  ) async {
    if (!installed.any((s) => s.startsWith('@') || s.startsWith('github:')))
      return [];
    final package = jsonDecode(
      await File('$bridgePath/package.json').readAsString(),
    ) as Map<String, dynamic>;
    final name = package['name'] as String;
    final url = (package['repository'] as Map)['url'] as String;
    final repository = Uri.parse(url.replaceFirst(RegExp(r'^git\+'), ''));
    if (repository.host != 'github.com')
      throw const FormatException('Unknown bridge repository');
    final repo = repository.path
        .replaceFirst(RegExp(r'^/'), '')
        .replaceFirst(RegExp(r'\.git$'), '');
    final github = 'github:${repo.toLowerCase()}';
    return [
      for (final spec in installed)
        if (spec == name ||
            spec.startsWith('$name@') ||
            spec.split('#').first.toLowerCase() == github)
          spec,
    ];
  }

  Future<void> connect(
    String bridgePath,
    Uri endpoint,
    List<PluginModelGrant> grants, {
    Set<String> legacyKeys = const {},
    Future<void> Function(List<Map<String, dynamic>>)? saveBackup,
  }) async {
    final selected = grants.where((g) => g.available).toList();
    if (selected.isEmpty) throw StateError('No enabled account');
    bridgePath = path.normalize(path.absolute(bridgePath));
    final command =
        _command ??
        (List<String> args, {String? input}) async =>
            _run(await _executable(), args, input: input);
    final before = _installedSpecs(await command(['plugin', 'list', '--json']));
    final distributions = await _distributionSpecs(before, bridgePath);
    await command(['plugin', 'add', bridgePath]);
    await command(['plugin', 'use', bridgePath, 'loongpass']);
    for (final grant in selected) {
      if ([
        grant.account.key,
        grant.token,
      ].any((v) => v.isEmpty || v.contains(RegExp(r'[\r\n]'))))
        throw const FormatException('Invalid account grant');
      await command([
        'plugin',
        'login',
        'loongpass',
        'api',
      ], input: '$endpoint\n${grant.account.key}\n${grant.token}\n');
    }
    // Native structured output is also the capability check. A successful
    // process exit alone does not prove every selected account was saved.
    final savedAccounts = _verifyGrants(
      await command(['plugin', 'list', '--json']),
      bridgePath,
      selected,
    );
    final retiredIds = savedAccounts.where(retiredAccount).toList();
    for (final id in retiredIds) {
      await command(['accounts', 'forget', 'loongpass', id]);
    }
    for (final spec in distributions) {
      await command(['plugin', 'rm', spec]);
    }
    if (distributions.isNotEmpty || retiredIds.isNotEmpty) {
      final output = await command(['plugin', 'list', '--json']);
      if (_verifyGrants(output, bridgePath, selected).any(retiredAccount)) {
        throw StateError('NovaDesk retained a retired account');
      }
      if (_installedSpecs(output).any(distributions.contains))
        throw StateError('NovaDesk retained a duplicate LoongPass distribution');
    }

    if (legacyKeys.isEmpty) return;
    final previous = await (_readProviders ?? _installedProviders)();
    final retired = previous.where((p) {
      final id = p['id'];
      if (id is! String ||
          !(id == 'loongpass' || id.startsWith('loongpass-')) ||
          !legacyKeys.contains(p['key']))
        return false;
      final urls = ['url', 'anthropic', 'responses', 'gemini']
          .map((k) => p[k])
          .whereType<String>()
          .where((v) => v.isNotEmpty)
          .toList();
      return urls.isNotEmpty &&
          urls.every((value) {
            final uri = Uri.tryParse(value);
            return uri != null &&
                uri.scheme == 'http' &&
                uri.userInfo.isEmpty &&
                {'127.0.0.1', 'localhost', '::1'}.contains(uri.host) &&
                uri.port == endpoint.port;
          });
    }).toList();
    if (retired.isEmpty) return;
    if (saveBackup == null) throw StateError('Connection backup unavailable');
    await saveBackup(retired);
    for (final row in retired) {
      // NovaDesk owns removal, group resolution, and moving affected clients to
      // a model still served. Never rewrite its or a client's settings here.
      await command(['provider', 'rm', row['id']]);
    }
  }

  /// "novadesk models" prints the public model ID as the first column, in the
  /// same group order as /v1/models. Scope the observation to our own groups.
  Future<List<String>> publicOrder(Iterable<String> ids) async {
    final own = ids.toSet();
    if (own.isEmpty) return [];
    final output =
        await (_command ??
            (List<String> args, {String? input}) async =>
                _run(await _executable(), args))(['models']);
    final order = <String>{};
    for (final line in const LineSplitter().convert(output)) {
      final id = line.trimLeft().split(RegExp(r'\s+')).first;
      if (own.contains(id)) order.add(id);
    }
    return order.toList();
  }

  /// Only Auto and explicit user choices become native public groups. Their
  /// account-scoped members retain native protocol conversion and failover.
  Future<List<String>> syncRouting(
    String bridgePath,
    NovaDeskModelRouting routing, {
    Set<String> previousGroups = const {},
  }) async {
    bridgePath = path.normalize(path.absolute(bridgePath));
    final command =
        _command ??
        (List<String> args, {String? input}) async =>
            _run(await _executable(), args, input: input);
    final listing = jsonDecode(await command(['plugin', 'list', '--json']));
    final provider = listing is Map
        ? (listing['providers'] as List? ?? const [])
              .whereType<Map>()
              .where((p) => p['id'] == 'loongpass')
              .firstOrNull
        : null;
    if (routing.groups.isNotEmpty && provider?['accountId'] is! String) {
      throw StateError('NovaDesk primary account unavailable');
    }
    // Native group creation resolves the provider's exposed catalog. Without
    // explicit picks NovaDesk exposes only its short default model list, which
    // can omit later accounts and prevent the entire routing graph from saving.
    if (provider != null) {
      // Listing is independent of serving: native groups need the full
      // dependency catalog, while agents are offered only the public groups.
      await command(['provider', 'listed', 'loongpass', 'no']);
      final ids = routing.exposed.toList()..sort();
      await command(
        ids.isEmpty
            ? ['provider', 'models', 'loongpass', 'none']
            : ['provider', 'set', 'loongpass', 'models=${ids.join(',')}'],
      );
    }
    // Empty native allowlists mean every model. Keep the old non-native Auto
    // sentinel for accounts with no bindings, so they cannot take other seats.
    for (final account in provider?['accounts'] as List? ?? const []) {
      final key = account['accountId'];
      if (key is! String) continue;
      await command([
        'provider',
        'account-models',
        'loongpass',
        key,
        ...routing.accountModels[key] ?? {'auto'},
      ]);
    }
    Future<void> syncGroup(String id) async {
      final group = routing.groups[id]!;
      final name = group.name;
      final options = [
        'name=$name',
        'models=${group.members.join(',')}',
        'routing=order',
        'stays=session',
        id == NovaDeskModelRouting.autoGroupId ? 'listed=yes' : 'listed=no',
      ];
      try {
        await command(['group', 'set', id, ...options]);
      } on NovaDeskCommandFailure catch (error) {
        if (!error.missingGroup) rethrow;
        await command(['group', 'add', name, 'id=$id', ...options]);
      }
    }

    for (final id in routing.groups.keys.where(
      (id) => id != NovaDeskModelRouting.autoGroupId,
    )) {
      await syncGroup(id);
    }
    final order = await publicOrder(routing.publicIds);
    routing.usePublicOrder(order);
    if (routing.groups.containsKey(NovaDeskModelRouting.autoGroupId)) {
      await syncGroup(NovaDeskModelRouting.autoGroupId);
    }
    // Expose aliases only after every target exists. A retry can complete a
    // partially written group without pointing new requests at a missing one.
    await command([
      'plugin',
      'options',
      bridgePath,
      jsonEncode({
        'routes': routing.aliases,
        if (routing.exposed.isNotEmpty) 'catalogRevision': routing.catalogRevision,
      }),
    ]);
    final obsolete = previousGroups
        .difference(routing.groups.keys.toSet())
        .toList();
    // NovaDesk refuses to delete a child still referenced by its parent group.
    if (obsolete.remove(NovaDeskModelRouting.autoGroupId)) {
      obsolete.insert(0, NovaDeskModelRouting.autoGroupId);
    }
    for (final id in obsolete) {
      try {
        await command(['group', 'rm', id]);
      } on NovaDeskCommandFailure catch (error) {
        if (!error.missingGroup) rethrow;
      }
    }
    return order;
  }

  Future<List<Map<String, dynamic>>> _installedProviders() async {
    // Installed layouts only. Portable NovaDesk chooses its own data directory;
    // never use the installed profile to authorize deleting a portable row.
    var location = File(await _executable()).absolute.parent;
    if (Platform.isMacOS && location.path.endsWith('.app/Contents/MacOS'))
      location = location.parent.parent.parent;
    if (await File('${location.path}/.portable').exists() ||
        await Directory('${location.path}/data').exists())
      return [];
    final xdg = Platform.environment['XDG_CONFIG_HOME'];
    final home =
        Platform.environment[Platform.isWindows ? 'USERPROFILE' : 'HOME'];
    if (home == null) return [];
    final directory = xdg != null && Directory(xdg).isAbsolute
        ? xdg
        : '$home/.config';
    final file = File('$directory/novadesk/providers.json');
    if (!await file.exists()) return [];
    if (await file.length() > 32 << 20)
      throw const FormatException('Provider document too large');
    final value = jsonDecode(await file.readAsString());
    if (value is! Map || value['providers'] is! List)
      throw const FormatException('Unknown NovaDesk provider document');
    return [
      for (final row in value['providers']) Map<String, dynamic>.from(row),
    ];
  }

  Future<String> _executable() async {
    if (_locateExecutable != null) return _locateExecutable();
    final candidates = <String>[
      for (final directory in (Platform.environment['PATH'] ?? '').split(
        Platform.isWindows ? ';' : ':',
      ))
        if (directory.isNotEmpty)
          '$directory/${Platform.isWindows ? 'novadesk.exe' : 'novadesk'}',
      if (Platform.isMacOS) ...[
        '/Applications/NovaDesk.app/Contents/MacOS/novadesk',
        '${Platform.environment['HOME']}/Applications/NovaDesk.app/Contents/MacOS/novadesk',
      ],
    ];
    for (final path in candidates) {
      if (await File(path).exists()) return path;
    }
    throw StateError('NovaDesk executable unavailable');
  }

  Future<String> _run(
    String executable,
    List<String> arguments, {
    String? input,
    String? workingDirectory,
    Duration timeout = const Duration(minutes: 2),
  }) async {
    final child = await Process.start(
      executable,
      arguments,
      environment: {'NO_COLOR': '1'},
      workingDirectory: workingDirectory,
    );
    final output = child.stdout
            .fold<List<int>>(<int>[], (bytes, chunk) {
              if (bytes.length + chunk.length > 16 << 20) {
                child.kill();
                throw const FormatException('NovaDesk output too large');
              }
              bytes.addAll(chunk);
              return bytes;
            })
            .then(utf8.decode),
        errors = child.stderr
            .transform(const Utf8Decoder(allowMalformed: true))
            .fold<String>(
              '',
              (value, chunk) => value.length >= 16384 ? value : value + chunk,
            );
    if (input != null) child.stdin.write(input);
    await child.stdin.close();
    try {
      final results = await Future.wait<Object?>([
        child.exitCode,
        output,
        errors,
      ], eagerError: true).timeout(timeout);
      if (results[0] != 0) {
        // Keep native diagnostics private. Only classify the exact documented
        // missing-group result needed for idempotent create/remove operations.
        final missing =
            arguments.length >= 3 &&
            arguments.first == 'group' &&
            (results[2] as String).contains('no group "${arguments[2]}"');
        throw NovaDeskCommandFailure(missingGroup: missing);
      }
      return results[1] as String;
    } finally {
      child.kill();
    }
  }
}
