import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show SelectableText;
import 'package:flutter/services.dart';

import 'operation_channel.dart';
import 'plugin_accounts.dart';
import 'plugin_runtime.dart' show PluginRuntimeFailure;
import 'plugin_sign_in.dart';
import 'plugin_zcode_binding.dart';
import 'select_field_semantics.dart';

String? _bindingError(Object error) => switch (error) {
  PluginSignInFailure(:final message) => _bindingMessage(message),
  PluginRuntimeFailure(:final code) => _bindingMessage(code),
  _ => null,
};

String? _bindingMessage(String code) => switch (code) {
  'zcode_device_in_use' => zcodeBindingGuidance,
  'zcode_account_device_mismatch' => '这个账号已有其他设备绑定。请在现有账号中核对绑定后重新授权。',
  'zcode_device_required' => '当前没有可用于这次授权的 ZCode 设备。',
  'zcode_authorization_target_changed' => '授权身份已变更。请重新选择账号。',
  _ => null,
};

typedef LoginRegion = ({String key, String value});
typedef LoginMethod = ({
  String provider,
  String type,
  String label,
  LoginRegion? region,
});

class PluginSignInDialog extends StatefulWidget {
  const PluginSignInDialog({
    super.key,
    this.animation,
    required this.accounts,
    required this.providerIds,
    required this.title,
    this.initialProvider,
    this.repeatMethod,
    this.quickStart = false,
    this.onMethodSaved,
    this.target,
    this.localZcodeDevice,
    this.switchDevice = false,
    this.beforeDeviceChange,
    this.registrationUrl,
  });
  final Animation<double>? animation;
  final PluginAccounts accounts;
  final Set<String> providerIds;
  final String title;
  final String? initialProvider;
  final LoginMethod? repeatMethod;
  final bool quickStart;
  final ValueChanged<LoginMethod>? onMethodSaved;
  final PluginAccount? target;
  final String? localZcodeDevice;
  final bool switchDevice;
  final Future<void> Function()? beforeDeviceChange;
  final Uri? registrationUrl;
  @override
  State<PluginSignInDialog> createState() => _PluginSignInDialogState();
}

enum _Step {
  preparing,
  select,
  starting,
  prompt,
  key,
  code,
  waiting,
  expired,
  failed,
}

class _PluginSignInDialogState extends State<PluginSignInDialog> {
  static const _channel = filesChannel;
  late PluginSignIn _signIn;
  final _input = TextEditingController();
  final _inputs = <String, String>{};
  String? _provider, _selected, _error, _browserError;
  int? _method;
  LoginRegion? _savedRegion, _repeatRegion;
  Map<String, dynamic>? _prompt, _authorization;
  _Step _step = _Step.preparing;
  bool _busy = false, _ended = false;
  bool _registrationOpened = false;
  late final PluginAccount? _target = switch (widget.target) {
    final target?
        when target.uid.isNotEmpty &&
            widget.accounts.providers[target.provider]?['reauthorize'] ==
                true =>
      target,
    _ => null,
  };
  bool _useLocalDevice = false;

  DateTime? get _codeExpiry {
    final milliseconds = _authorization?['deviceCodeExpiresAt'];
    return milliseconds is int
        ? DateTime.fromMillisecondsSinceEpoch(milliseconds)
        : null;
  }

  String _waitingMessage() {
    final expiry = _codeExpiry;
    if (expiry == null) return '请在官方页面完成授权，正在等待结果。';
    final time = [
      expiry.hour,
      expiry.minute,
      expiry.second,
    ].map((part) => part.toString().padLeft(2, '0')).join(':');
    return '请在浏览器完成登录。授权码有效至 $time，过期后可在这里获取新码。';
  }

  bool get _selectedDeviceConflict =>
      _target != null &&
      zcodeBindingConflicts(
        _target,
        widget.accounts.accounts,
        device: _useLocalDevice ? widget.localZcodeDevice : _target.zcodeDevice,
      );

  String? get _localDeviceLabel => zcodeBindingLabel(
    widget.localZcodeDevice,
    widget.accounts.accounts,
    selecting: true,
  );

  List<Map> get _methods => [
    for (final m
        in widget.accounts.providers[_provider]?['methods'] as List? ??
            const [])
      m is Map ? m : const <String, dynamic>{},
  ];
  Map get _chosen => _method != null && _method! < _methods.length
      ? _methods[_method!]
      : const <String, dynamic>{};
  bool get _invitationAvailable =>
      _target == null &&
      widget.registrationUrl != null &&
      _chosen['type'] == 'oauth';

  @override
  void initState() {
    super.initState();
    _signIn = PluginSignIn(widget.accounts.runtime, onSaved: _saved);
    widget.accounts.addListener(_providersChanged);
    _configureMethods();
  }

  bool get _waitingForMethods =>
      widget.accounts.providers.isEmpty &&
      !widget.accounts.catalogReady &&
      widget.accounts.error == null;

  void _providersChanged() {
    if (!_ended && _step == _Step.preparing && !_waitingForMethods) {
      setState(_configureMethods);
    }
  }

  void _configureMethods() {
    if (_waitingForMethods) return;
    if (widget.accounts.providers.isEmpty && widget.accounts.error != null) {
      _step = _Step.failed;
      _error = '未能读取登录方式，请重试。';
      return;
    }
    _step = _Step.select;
    _useLocalDevice = widget.switchDevice && widget.localZcodeDevice != null;
    final available = widget.providerIds.where(
      widget.accounts.providers.containsKey,
    );
    final preferred = widget.repeatMethod?.provider ?? widget.initialProvider;
    _provider = available.contains(preferred)
        ? preferred
        : available.firstOrNull;
    _selectMethod();
    final repeat = widget.repeatMethod;
    if (repeat != null &&
        widget.target == null &&
        repeat.provider == _provider) {
      final matching = _methods.indexed.where(
        (entry) =>
            entry.$2['type'] == repeat.type &&
            (entry.$2['label'] ?? '') == repeat.label,
      );
      if (matching.length == 1) {
        _method = matching.single.$1;
        _repeatRegion = repeat.region;
        _step = _Step.starting;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && !_ended) unawaited(_run(_next));
        });
      }
    }
    if (widget.quickStart &&
        repeat == null &&
        widget.target == null &&
        available.length == 1 &&
        _methods.length == 1 &&
        _chosen['type'] == 'oauth' &&
        !_invitationAvailable) {
      _step = _Step.starting;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_ended) unawaited(_run(_next));
      });
    }
    if (widget.switchDevice) {
      _step = _Step.starting;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_ended) unawaited(_run(_begin));
      });
    }
  }

  Future<void> _saved(String key) => widget.accounts.authorizationSaved(
    key,
    expectedRegistrationId: _target?.registrationId,
  );

  void _selectMethod() {
    _method = null;
    for (var i = 0; i < _methods.length; i++) {
      if ({'oauth', 'api'}.contains(_methods[i]['type'])) {
        _method = i;
        break;
      }
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy || _ended) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted && !_ended)
        setState(() {
          _step = _Step.failed;
          _error = _bindingError(e) ?? '授权未完成。请核对官方页面的结果后重新开始。';
        });
    } finally {
      if (mounted && !_ended) setState(() => _busy = false);
    }
  }

  Future<void> _next() async {
    if (_target != null) return _begin();
    final prompt = await _signIn.nextPrompt(_provider!, _method!, _inputs);
    if (!mounted || _ended) return;
    if (prompt != null) {
      if (!{'select', 'text', 'password'}.contains(prompt['type']) ||
          prompt['key'] is! String)
        throw StateError('Unsupported native prompt');
      final region = _repeatRegion;
      if (region != null &&
          prompt['type'] == 'select' &&
          prompt['key'] == region.key) {
        _repeatRegion = null;
        final options = (prompt['options'] as List? ?? const [])
            .whereType<Map>();
        if (options.any((o) => o['value'] == region.value) &&
            await _signIn.validate(
                  _provider!,
                  _method!,
                  region.key,
                  region.value,
                ) ==
                null) {
          if (!mounted || _ended) return;
          _inputs[region.key] = region.value;
          _savedRegion = region;
          return _next();
        }
        if (!mounted || _ended) return;
      }
      setState(() {
        _prompt = prompt;
        _step = _Step.prompt;
        _selected = null;
        _input.clear();
      });
      return;
    }
    if (_chosen['type'] == 'api') {
      if (_chosen['keyless'] == true || _chosen['keyAsked'] == true) {
        _complete(await _signIn.apiKey(_provider!, _method!, _inputs, ''));
      } else {
        setState(() {
          _step = _Step.key;
          _input.clear();
        });
      }
      return;
    }
    await _begin();
  }

  Future<void> _begin() async {
    if (widget.switchDevice && (_target == null || !_useLocalDevice)) {
      throw PluginSignInFailure('zcode_device_required');
    }
    if (_target != null &&
        !widget.accounts.accounts.any(
          (a) =>
              a.key == _target.key &&
              a.registrationId == _target.registrationId &&
              a.uid == _target.uid &&
              a.realm == _target.realm,
        )) {
      throw StateError('Authorization target changed');
    }
    if (_selectedDeviceConflict) {
      throw PluginSignInFailure('zcode_device_in_use');
    }
    if (_useLocalDevice &&
        _target != null &&
        widget.localZcodeDevice != _target.zcodeDevice) {
      await widget.beforeDeviceChange?.call();
      if (!mounted || _ended) return;
    }
    final auth = await _signIn.begin(
      _target?.provider ?? _provider!,
      _target == null ? _method! : null,
      _inputs,
      account: _target?.key,
      context: _target == null
          ? null
          : {
              'expectedUid': _target.uid,
              'expectedRealm': _target.realm,
              if (_useLocalDevice && widget.localZcodeDevice != null)
                'device': widget.localZcodeDevice!,
            },
    );
    if (!mounted || _ended) return;
    if (!{'auto', 'code'}.contains(auth['method'])) {
      throw StateError('Unsupported authorization callback');
    }
    setState(() {
      _authorization = auth;
      _step = auth['method'] == 'auto' ? _Step.waiting : _Step.code;
      _input.clear();
    });
    if (auth['url'] is String &&
        (auth['url'] as String).isNotEmpty &&
        auth['opened'] != true)
      await _open();
    if (mounted && !_ended && _step == _Step.waiting) unawaited(_finish());
  }

  Future<void> _continue() => _run(() async {
    if (_step == _Step.select) {
      return _next();
    }
    if (_step == _Step.prompt) {
      final value = _prompt!['type'] == 'select' ? _selected : _input.text;
      if (value == null) {
        setState(() => _error = '请选择一项。');
        return;
      }
      final error = await _signIn.validate(
        _provider!,
        _method!,
        _prompt!['key'],
        value,
      );
      if (!mounted || _ended) return;
      if (error != null) {
        setState(() => _error = error);
        return;
      }
      if (_prompt!['type'] == 'select' &&
          const {'region', 'site'}.contains(_prompt!['key'])) {
        _savedRegion = (key: _prompt!['key'] as String, value: value);
      }
      _inputs[_prompt!['key']] = value;
      return _next();
    }
    if (_step == _Step.key) {
      if (_input.text.trim().isEmpty) {
        setState(() => _error = '请填写 API key。');
        return;
      }
      _complete(
        await _signIn.apiKey(_provider!, _method!, _inputs, _input.text.trim()),
      );
    } else if (_step == _Step.code) {
      if (_input.text.trim().isEmpty) {
        setState(() => _error = '请填写官方返回的验证码。');
        return;
      }
      _complete(await _signIn.finish(code: _input.text.trim()));
    }
  });

  Future<void> _finish() async {
    try {
      _complete(await _signIn.finish());
    } catch (e) {
      if (!mounted || _ended) return;
      final expired =
          e is PluginSignInFailure &&
              e.message == 'authorization_code_expired' ||
          e is PluginRuntimeFailure &&
              e.code == 'request_timeout' &&
              _codeExpiry?.isAfter(DateTime.now()) == false;
      setState(() {
        if (expired) {
          _step = _Step.expired;
          _authorization = null;
          _browserError = null;
        } else {
          _step = _Step.failed;
          _error = _bindingError(e) ?? '官方授权尚未完成或等待已结束，请重新开始。';
        }
      });
    }
  }

  void _complete(String key) {
    if (mounted && !_ended) {
      _ended = true;
      if (widget.target == null && _provider != null && _method != null) {
        widget.onMethodSaved?.call((
          provider: _provider!,
          type: _chosen['type'] as String,
          label: _chosen['label'] as String? ?? '',
          region: _savedRegion,
        ));
      }
      Navigator.of(context).pop(key);
    }
  }

  void _cancel() {
    _ended = true;
    _signIn.cancel();
    Navigator.of(context).pop();
  }

  Future<bool> _open([Uri? link]) async {
    try {
      final uri = link ?? Uri.tryParse(_authorization?['url'] as String? ?? '');
      if (uri == null ||
          uri.scheme != 'https' ||
          uri.host.isEmpty ||
          uri.userInfo.isNotEmpty) {
        throw const FormatException();
      }
      await _channel.invokeMethod<void>('openExternalHTTPS', {
        'url': uri.toString(),
      });
      if (mounted) setState(() => _browserError = null);
      return true;
    } catch (_) {
      if (mounted) setState(() => _browserError = '未能打开浏览器，请再次尝试。');
      return false;
    }
  }

  Future<void> _copyLink() async {
    try {
      await Clipboard.setData(ClipboardData(text: _authorization!['url']));
    } catch (_) {
      if (mounted && !_ended)
        setState(() => _browserError = '未能复制授权链接，请再次尝试打开授权页面。');
    }
  }

  void _restart() {
    _signIn.cancel();
    _signIn = PluginSignIn(widget.accounts.runtime, onSaved: _saved);
    setState(() {
      _inputs.clear();
      _savedRegion = _repeatRegion = null;
      _input.clear();
      _prompt = null;
      _authorization = null;
      _error = null;
      _browserError = null;
      _registrationOpened = false;
      _step = _provider == null
          ? _Step.preparing
          : widget.switchDevice
          ? _Step.starting
          : _Step.select;
    });
    if (_step == _Step.preparing) {
      unawaited(widget.accounts.refresh().catchError((_) {}));
    } else if (widget.switchDevice) {
      unawaited(_run(_begin));
    }
  }

  Future<void> _renewCode() => _run(() async {
    _signIn.cancel();
    _signIn = PluginSignIn(widget.accounts.runtime, onSaved: _saved);
    setState(() => _step = _Step.starting);
    await _begin();
  });

  @override
  void dispose() {
    widget.accounts.removeListener(_providersChanged);
    _signIn.cancel();
    _input.dispose();
    super.dispose();
  }

  Future<void> _register() => _run(() async {
    final opened = await _open(widget.registrationUrl);
    if (mounted && !_ended && opened)
      setState(() => _registrationOpened = true);
  });

  Widget _entry(String label, {bool secret = false, String? placeholder}) =>
      FTextField(
        key: const Key('plugin-auth-input'),
        control: FTextFieldControl.managed(controller: _input),
        label: Text(label),
        size: FTextFieldSizeVariant.sm,
        hint: placeholder,
        enabled: !_busy,
        obscureText: secret,
        autocorrect: false,
        enableSuggestions: !secret,
        onSubmit: (_) => unawaited(_continue()),
      );

  @override
  Widget build(BuildContext context) => PopScope<String>(
    onPopInvokedWithResult: (didPop, _) {
      if (didPop) {
        _ended = true;
        _signIn.cancel();
      }
    },
    child: FDialog(
      animation: widget.animation,
      constraints: const BoxConstraints(minWidth: 280, maxWidth: 520),
      builder: (context, style) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '账号授权',
              style: context.theme.typography.body.xs.copyWith(
                color: context.theme.colors.mutedForeground,
              ),
            ),
            const SizedBox(height: 12),
            DefaultTextStyle(
              style: style.titleTextStyle,
              child: Text(_step == _Step.waiting ? '等待官方返回' : widget.title),
            ),
            const SizedBox(height: 12),
            Flexible(
              child: DefaultTextStyle(
                style: style.bodyTextStyle,
                child: SizedBox(
                  width: 480,
                  child: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (_step == _Step.preparing) const Text('正在读取登录方式…'),
                        if (_step == _Step.select && _target != null)
                          Text(
                            '将通过官方授权更新 ${_target.label}（${_target.realm} · ${_target.uid}）。',
                          ),
                        if (_step == _Step.select &&
                            _target?.provider == 'zcode') ...[
                          if (zcodeBindingOptions(
                            _target!,
                            widget.accounts.accounts,
                            widget.localZcodeDevice,
                          ).canSwitch)
                            FSelect<bool>(
                              key: const ValueKey('zcode-login-device'),
                              builder: selectFieldSemantics,
                              label: const Text('绑定设备'),
                              items: {
                                '沿用账号绑定 · ${zcodeBindingLabel(_target.zcodeDevice, widget.accounts.accounts) ?? '已保存设备'}':
                                    false,
                                '本机 ZCode · $_localDeviceLabel': true,
                              },
                              control: FSelectControl.lifted(
                                value: _useLocalDevice,
                                onChange: (v) => setState(
                                  () => _useLocalDevice = v ?? false,
                                ),
                              ),
                            )
                          else if (zcodeBindingLabel(
                                _target.zcodeDevice,
                                widget.accounts.accounts,
                              )
                              case final device?)
                            Text('继续使用已绑定设备 $device'),
                          if (_selectedDeviceConflict)
                            const Text(zcodeBindingGuidance),
                        ],
                        if (_step == _Step.select &&
                            _target == null &&
                            _provider == 'zcode' &&
                            _chosen['type'] == 'oauth' &&
                            widget.localZcodeDevice != null)
                          Text('本机 ZCode 设备 ID · $_localDeviceLabel'),
                        if (_step == _Step.select && _target == null) ...[
                          if (widget.providerIds
                                  .where(widget.accounts.providers.containsKey)
                                  .length >
                              1) ...[
                            FSelect<String>.rich(
                              builder: selectFieldSemantics,
                              key: const Key('plugin-auth-provider'),
                              label: const Text('平台'),
                              size: FTextFieldSizeVariant.sm,
                              enabled: !_busy,
                              format: (id) =>
                                  widget.accounts.providers[id]?['name']
                                      as String? ??
                                  id,
                              children: [
                                for (final id in widget.providerIds)
                                  if (widget.accounts.providers.containsKey(id))
                                    FSelectItem(
                                      value: id,
                                      title: Text(
                                        widget.accounts.providers[id]?['name']
                                                as String? ??
                                            id,
                                      ),
                                    ),
                              ],
                              control: FSelectControl.lifted(
                                value: _provider,
                                onChange: (value) => setState(() {
                                  _provider = value;
                                  _selectMethod();
                                }),
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],
                          if (_methods
                                  .where(
                                    (method) => {
                                      'oauth',
                                      'api',
                                    }.contains(method['type']),
                                  )
                                  .length >
                              1) ...[
                            FSelect<int>.rich(
                              builder: selectFieldSemantics,
                              key: const ValueKey('plugin-auth-method'),
                              label: const Text('授权方式'),
                              size: FTextFieldSizeVariant.sm,
                              enabled: !_busy,
                              format: (index) =>
                                  _methods[index]['label'] as String? ??
                                  '授权方式 ${index + 1}',
                              children: [
                                for (
                                  var index = 0;
                                  index < _methods.length;
                                  index++
                                )
                                  if ({
                                    'oauth',
                                    'api',
                                  }.contains(_methods[index]['type']))
                                    FSelectItem(
                                      value: index,
                                      title: Text(
                                        _methods[index]['label'] as String? ??
                                            '授权方式 ${index + 1}',
                                      ),
                                    ),
                              ],
                              control: FSelectControl.lifted(
                                value: _method,
                                onChange: (value) =>
                                    setState(() => _method = value),
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],
                          if (_method != null) ...[
                            Text(
                              _chosen['type'] == 'api'
                                  ? '使用平台提供的 API 密钥授权。'
                                  : '将在官方窗口中完成授权。成功后，账号会保存到 LoongPass。',
                            ),
                            if (_methods
                                    .where(
                                      (method) => {
                                        'oauth',
                                        'api',
                                      }.contains(method['type']),
                                    )
                                    .length ==
                                1)
                              Padding(
                                padding: const EdgeInsets.only(top: 8),
                                child: Text(
                                  _chosen['label'] as String? ?? '官方授权',
                                  style: context.theme.typography.body.xs
                                      .copyWith(
                                        color: context
                                            .theme
                                            .colors
                                            .mutedForeground,
                                      ),
                                ),
                              ),
                          ],
                          if (_method == null)
                            const Padding(
                              padding: EdgeInsets.only(top: 12),
                              child: Text('平台授权方式暂不可用，请关闭后刷新账号列表。'),
                            ),
                          if (_invitationAvailable)
                            Padding(
                              padding: const EdgeInsets.only(top: 12),
                              child: Text(
                                _registrationOpened
                                    ? '请在官方邀请页完成注册，然后继续账号授权。邀请关系与奖励资格由平台确认。'
                                    : '新用户可使用已保存的邀请码前往官方邀请页注册，完成注册后继续授权。',
                              ),
                            ),
                        ],
                        if (_step == _Step.prompt)
                          if (_prompt!['type'] == 'select')
                            FSelect<String>.rich(
                              builder: selectFieldSemantics,
                              key: const Key('plugin-auth-prompt-select'),
                              label: Text(
                                _prompt!['message'] as String? ?? '请选择',
                              ),
                              size: FTextFieldSizeVariant.sm,
                              enabled: !_busy,
                              format: (value) {
                                final options =
                                    _prompt!['options'] as List? ?? const [];
                                final option = options
                                    .whereType<Map>()
                                    .where((option) => option['value'] == value)
                                    .firstOrNull;
                                return option?['label'] as String? ?? value;
                              },
                              children: [
                                for (final option
                                    in _prompt!['options'] as List? ?? const [])
                                  if (option is Map &&
                                      option['value'] is String)
                                    FSelectItem(
                                      value: option['value'] as String,
                                      title: Text(
                                        option['label'] as String? ??
                                            option['value'] as String,
                                      ),
                                    ),
                              ],
                              control: FSelectControl.lifted(
                                value: _selected,
                                onChange: (value) =>
                                    setState(() => _selected = value),
                              ),
                            )
                          else
                            _entry(
                              _prompt!['message'] as String? ?? '请填写',
                              secret: _prompt!['type'] == 'password',
                              placeholder: _prompt!['placeholder'] as String?,
                            ),
                        if (_step == _Step.key)
                          _entry(
                            _chosen['label'] as String? ?? 'API key',
                            secret: true,
                            placeholder: _chosen['placeholder'] as String?,
                          ),
                        if (_authorization != null) ...[
                          if ((_authorization!['instructions'] as String? ?? '')
                              .isNotEmpty)
                            SelectableText(_authorization!['instructions']),
                          if ((_authorization!['url'] as String? ?? '')
                              .isNotEmpty) ...[
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                FButton(
                                  variant: FButtonVariant.ghost,
                                  size: FButtonSizeVariant.sm,
                                  mainAxisSize: MainAxisSize.min,
                                  child: const Text('打开授权页面'),
                                  onPress: _open,
                                ),
                                FButton(
                                  variant: FButtonVariant.ghost,
                                  size: FButtonSizeVariant.sm,
                                  mainAxisSize: MainAxisSize.min,
                                  child: const Text('复制授权链接'),
                                  onPress: _copyLink,
                                ),
                              ],
                            ),
                          ],
                        ],
                        if (_browserError != null)
                          Text(
                            _browserError!,
                            style: TextStyle(color: context.theme.colors.error),
                          ),
                        if (_step == _Step.code) ...[
                          const SizedBox(height: 12),
                          _entry('官方验证码', secret: true),
                        ],
                        if (_step == _Step.waiting)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            child: Text(_waitingMessage()),
                          ),
                        if (_step == _Step.expired)
                          const Text('授权码已到期。可以先在浏览器完成登录，再获取新码。'),
                        if (_busy ||
                            _step == _Step.waiting ||
                            _step == _Step.preparing)
                          const FProgress(),
                        if (_error != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: Text(
                              _error!,
                              style: TextStyle(
                                color: context.theme.colors.error,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.end,
              children: [
                FButton(
                  variant: FButtonVariant.ghost,
                  size: FButtonSizeVariant.sm,
                  mainAxisSize: MainAxisSize.min,
                  child: const Text('取消'),
                  onPress: _cancel,
                ),
                if (_step == _Step.select &&
                    _invitationAvailable &&
                    !_registrationOpened)
                  FButton(
                    variant: FButtonVariant.ghost,
                    size: FButtonSizeVariant.sm,
                    mainAxisSize: MainAxisSize.min,
                    onPress: _busy ? null : _register,
                    child: const Text('邀请注册'),
                  ),
                if (_step == _Step.expired || _step == _Step.failed)
                  FButton(
                    variant: FButtonVariant.primary,
                    size: FButtonSizeVariant.sm,
                    mainAxisSize: MainAxisSize.min,
                    child: Text(_step == _Step.expired ? '获取新授权码' : '重新开始'),
                    onPress: _busy
                        ? null
                        : _step == _Step.expired
                        ? _renewCode
                        : _restart,
                  )
                else if (_step != _Step.waiting &&
                    _step != _Step.starting &&
                    _step != _Step.preparing)
                  FButton(
                    variant: FButtonVariant.primary,
                    size: FButtonSizeVariant.sm,
                    mainAxisSize: MainAxisSize.min,
                    child: Text(
                      _step == _Step.code || _step == _Step.key
                          ? '完成授权'
                          : _step == _Step.select
                          ? _registrationOpened
                                ? '继续授权'
                                : '开始授权'
                          : '继续',
                    ),
                    onPress:
                        _busy ||
                            _target == null && _method == null ||
                            _step == _Step.select && _selectedDeviceConflict
                        ? null
                        : _continue,
                  ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}
