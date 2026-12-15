// Native regression fixture: no application services, accounts or preferences.
import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart';

import '../lib/select_field_semantics.dart';
import 'read_only_field_smoke.dart';

const _probe = MethodChannel('loongpass.test/accessibility');

Future<void> _terminateApp(int code) async {
  await stdout.flush();
  await stderr.flush();
  if (code == 0) {
    try {
      await _probe.invokeMethod<void>('terminate');
      await Future<void>.delayed(const Duration(seconds: 5));
    } catch (_) {}
  }
  exit(code);
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final field = Platform.environment['LOONGPASS_TEST_FIELD'];
  final fields = (Platform.environment['LOONGPASS_TEST_FIELDS'] ?? '')
      .split(',')
      .where((name) => name.isNotEmpty)
      .toList();
  // AppKit enables semantics after its native bridge exists. Let that signal
  // create the first tree, as in the desktop app.
  runApp(
    MaterialApp(
      localizationsDelegates: FLocalizations.localizationsDelegates,
      supportedLocales: FLocalizations.supportedLocales,
      builder: (context, child) =>
          FTheme(data: FTheme.neutral.light.desktop, child: child!),
      home: switch (field) {
        final String single => ReadOnlyFieldSmoke(single),
        null when fields.isNotEmpty && !const bool.fromEnvironment('LEGACY_SELECTOR') =>
          _CombinedSmoke(fields),
        null => const _Smoke(),
      },
    ),
  );
}

class _CombinedSmoke extends StatefulWidget {
  const _CombinedSmoke(this.fields);
  final List<String> fields;

  @override
  State<_CombinedSmoke> createState() => _CombinedSmokeState();
}

class _CombinedSmokeState extends State<_CombinedSmoke> {
  // null = selector stage, '' = blank transition frame, non-empty = field stage.
  String? _stage;
  int _nextField = 0;
  var _failed = false;

  void _advance() {
    if (_nextField >= widget.fields.length) {
      unawaited(_terminateApp(_failed ? 1 : 0));
      return;
    }
    final next = widget.fields[_nextField++];
    setState(() => _stage = '');
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      stdout.writeln('Checking native $next');
      await stdout.flush();
      if (!mounted) return;
      setState(() => _stage = next);
    });
  }

  void _recordFailure(Object _, StackTrace _) {
    _failed = true;
    _advance();
  }

  @override
  Widget build(BuildContext context) => switch (_stage) {
    null => _Smoke(onPassed: _advance, onFailed: _recordFailure),
    '' => const Scaffold(body: SizedBox.shrink()),
    final String field => ReadOnlyFieldSmoke(
      field,
      key: ValueKey(field),
      onPassed: _advance,
      onFailed: _recordFailure,
    ),
  };
}

class _Smoke extends StatefulWidget {
  const _Smoke({this.onPassed, this.onFailed});
  final VoidCallback? onPassed;
  final void Function(Object error, StackTrace stack)? onFailed;

  @override
  State<_Smoke> createState() => _SmokeState();
}

class _SmokeState extends State<_Smoke> {
  var value = 'zcode';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _run());
  }

  Future<void> _select(String next) async {
    setState(() => value = next);
    stdout.writeln('Changed selector: $next');
    await WidgetsBinding.instance.endOfFrame;
  }

  Future<int> _expectSearchField(String query) async {
    stdout.writeln('Checking "$query" search field with $value selected');
    await stdout.flush();
    final elapsed = Stopwatch()..start();
    Map<String, dynamic>? snapshot;
    do {
      snapshot = await _probe.invokeMapMethod<String, dynamic>(
        'visibleTextFields',
        query,
      );
      final roles = snapshot?['roles'] as List? ?? const [];
      final fields = snapshot?['sizedFields'] as int? ?? 0;
      // AppKit can expose the current query through the shared field editor.
      final hasQuery = (snapshot?['field'] as Map?)?.isNotEmpty ?? false;
      if (fields > 0 && roles.contains('AXTextField') && hasQuery) {
        return fields;
      }
      await Future<void>.delayed(const Duration(milliseconds: 100));
    } while (elapsed.elapsed < const Duration(seconds: 15));
    throw StateError(
      'Expected a sized AXTextField on the "$query" search page, saw $snapshot',
    );
  }

  Future<void> _run() async {
    final navigator = Navigator.of(context);
    try {
      if (const bool.fromEnvironment('LEGACY_SELECTOR')) {
        for (var i = 0; i < 5; i++) {
          await Future<void>.delayed(const Duration(seconds: 1));
          await _select(i.isEven ? 'workbuddy' : 'zcode');
        }
        await Future<void>.delayed(const Duration(seconds: 1));
      } else {
        await _select('workbuddy');
        for (final query in ['First search', 'Second search']) {
          await _select('zcode');
          final route = MaterialPageRoute<void>(
            builder: (_) => _SearchPage(query),
          );
          unawaited(navigator.push<void>(route));
          await _expectSearchField(query);
          await _select('workbuddy');
          final fields = await _expectSearchField(query);
          stdout.writeln('NATIVE_TEXT_FIELD_FRAME_AND_ROLE $fields');
          await stdout.flush();
          navigator.pop();
          await route.completed;
        }
      }
      stdout.writeln('NATIVE_SELECTOR_SMOKE_PASS');
      await stdout.flush();
      if (widget.onPassed case final onPassed?) {
        onPassed();
      } else {
        await _terminateApp(0);
      }
    } catch (error, stack) {
      stderr.writeln('$error\n$stack');
      await stderr.flush();
      if (widget.onFailed case final onFailed?) {
        onFailed(error, stack);
      } else {
        exit(1);
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: SizedBox(
        width: 320,
        child: FSelect<String>(
          builder: const bool.fromEnvironment('LEGACY_SELECTOR')
              ? (context, style, variants, child) => child
              : selectFieldSemantics,
          items: const {'ZCode': 'zcode', 'WorkBuddy 国内版': 'workbuddy'},
          control: FSelectControl.lifted(
            value: value,
            onChange: (next) => setState(() => value = next!),
          ),
        ),
      ),
    ),
  );
}

class _SearchPage extends StatefulWidget {
  const _SearchPage(this.query);
  final String query;

  @override
  State<_SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends State<_SearchPage> {
  final suggestions = OverlayPortalController()..show();
  late final controller = TextEditingController(text: widget.query);

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: OverlayPortal(
        controller: suggestions,
        overlayChildBuilder: (_) => const Align(
          alignment: Alignment.bottomCenter,
          child: Text('Search suggestions'),
        ),
        child: SizedBox(
          width: 240,
          child: TextField(controller: controller, autofocus: true),
        ),
      ),
    ),
  );
}
