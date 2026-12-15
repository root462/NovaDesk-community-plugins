import 'dart:io';

import 'package:flutter/services.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart';

/// Exercises the unwrapped widgets against AppKit, including changes of role.
class ReadOnlyFieldSmoke extends StatefulWidget {
  const ReadOnlyFieldSmoke(
    this.field, {
    this.onPassed,
    this.onFailed,
    super.key,
  });

  final String field;
  final VoidCallback? onPassed;
  final void Function(Object error, StackTrace stack)? onFailed;

  @override
  State<ReadOnlyFieldSmoke> createState() => _ReadOnlyFieldSmokeState();
}

class _ReadOnlyFieldSmokeState extends State<ReadOnlyFieldSmoke> {
  static const probe = MethodChannel('loongpass.test/accessibility');
  final controller = TextEditingController(text: 'First value');
  var day = 10;
  var enabled = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _run());
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  Future<void> _expectValue(
    String role,
    String value, {
    String? selection,
  }) async {
    final selected = selection == null ? '' : ' selecting "$selection"';
    stdout.writeln('Checking ${widget.field} for $role with "$value"$selected');
    await stdout.flush();
    // AppKit receives the new role, value and selection from a rendered frame.
    // A paused desktop window can still answer probes with its previous tree.
    final binding = WidgetsBinding.instance;
    binding.scheduleFrame();
    await binding.endOfFrame;
    Map<String, dynamic>? snapshot;
    for (var attempt = 0; attempt < 60; attempt++) {
      snapshot = await probe.invokeMapMethod<String, dynamic>(
        'visibleTextFields',
        value,
      );
      final values = snapshot?['values'] as Map?;
      final field = snapshot?['field'] as Map?;
      if (((values?[role] as List?)?.contains(value) ?? false) &&
          (selection == null || field?['selection'] == selection) &&
          (!widget.field.startsWith('disabled') ||
              field?['enabled'] == enabled)) {
        return;
      }
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    throw StateError(
      'Expected $role with "$value" and selection $selection, saw $snapshot',
    );
  }

  Future<void> _run() async {
    try {
      final calendar = widget.field == 'calendar';
      await _expectValue('AXStaticText', calendar ? 'Day 10' : 'First value');
      setState(() {
        day = 11;
        controller.text = 'Second value';
      });
      await _expectValue('AXStaticText', calendar ? 'Day 11' : 'Second value');
      if (widget.field == 'readOnly') {
        controller.selection = const TextSelection(
          baseOffset: 0,
          extentOffset: 6,
        );
        await _expectValue('AXStaticText', 'Second value', selection: 'Second');
      }
      if (widget.field == 'disabled' || widget.field == 'readOnly') {
        setState(() => enabled = true);
        controller.text = 'Editable value';
        await _expectValue('AXTextField', 'Editable value');
        setState(() => enabled = false);
        controller.text = 'Final value';
        await _expectValue('AXStaticText', 'Final value');
      }
      stdout.writeln('NATIVE_FIELD_PASS ${widget.field}');
      await stdout.flush();
      if (widget.onPassed case final onPassed?) {
        onPassed();
      } else {
        exit(0);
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
        child: switch (widget.field) {
          'calendar' => FDateField.calendar(
            clearable: false,
            format: (_, value, _) => 'Day ${value.day}',
            selectionControl: FDateSelectionControl.liftedSingle(
              value: DateTime.utc(2026, 11, day),
              onChange: (date) => setState(() => day = date!.day),
            ),
          ),
          'selectable' => SelectableText(controller.text),
          'readOnly' => TextField(controller: controller, readOnly: !enabled),
          'disabled' => TextField(controller: controller, enabled: enabled),
          // A custom control can be disabled without also setting readOnly.
          'disabledSemantics' => Semantics(
            textField: true,
            enabled: false,
            value: controller.text,
            child: const SizedBox(height: 40),
          ),
          _ => throw ArgumentError.value(widget.field),
        },
      ),
    ),
  );
}
