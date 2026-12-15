import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'account_contacts.dart';
import 'workspace_controls.dart';

Future<void> editAccountContactNote(
  BuildContext context,
  AccountContacts note,
  Future<void> Function(String, String) save,
) => showFDialog<void>(
  context: context,
  builder: (context, style, animation) => FDialog(
    animation: animation,
    constraints: const BoxConstraints(maxWidth: 400),
    builder: (context, style) => _ContactNoteEditor(note, save),
  ),
);

class _ContactNoteEditor extends StatefulWidget {
  const _ContactNoteEditor(this.note, this.save);
  final AccountContacts note;
  final Future<void> Function(String, String) save;
  @override
  State<_ContactNoteEditor> createState() => _ContactNoteEditorState();
}

class _ContactNoteEditorState extends State<_ContactNoteEditor> {
  late final _phone = TextEditingController(text: widget.note.phone);
  late final _email = TextEditingController(text: widget.note.email);
  String? _error;
  bool _saving = false;

  Future<void> _save() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      await widget.save(_phone.text, _email.text);
      if (mounted) Navigator.pop(context);
    } on FormatException catch (error) {
      if (mounted)
        setState(() {
          _saving = false;
          _error = error.message;
        });
    } catch (_) {
      if (mounted)
        setState(() {
          _saving = false;
          _error = '保存失败，请关闭后重新打开账号资料。';
        });
    }
  }

  @override
  void dispose() {
    _phone.dispose();
    _email.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(20),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FTextField(
          control: FTextFieldControl.managed(controller: _phone),
          autofocus: true,
          label: const Text('手填手机号'),
          hint: '手机号或末 2 至 4 位',
          enabled: !_saving,
          autocorrect: false,
          enableSuggestions: false,
          onSubmit: (_) => _save(),
        ),
        const SizedBox(height: 10),
        FTextField(
          control: FTextFieldControl.managed(controller: _email),
          label: const Text('手填邮箱'),
          enabled: !_saving,
          autocorrect: false,
          enableSuggestions: false,
          onSubmit: (_) => _save(),
        ),
        if (_error != null) Text(_error!),
        const SizedBox(height: 12),
        Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            WorkspaceAction(
              '取消',
              _saving ? null : () => Navigator.pop(context),
              link: true,
            ),
            const SizedBox(width: 8),
            WorkspaceAction('保存', _saving ? null : _save),
          ],
        ),
      ],
    ),
  );
}
