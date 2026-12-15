import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'credit_amount.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'plugin_model_catalog.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';

String modelSourceName(String provider) {
  final app = ManagedApp.forProvider(provider);
  return app == null ? provider : '${app.navigationLabel} · ${app.region}';
}

String modelExpiryText(PluginModelBinding binding) {
  final expiry = binding.expiry;
  if (expiry == null) return '额度到期时间未知';
  final at = expiry.at.toLocal().toString().substring(0, 16);
  final amount = expiry.amount;
  return '${amount == null ? '' : '${accountPoints(amount.amount)} ${amount.unit} · '}$at 到期';
}

String _remaining(PluginModelBinding binding) {
  final values = <String>[];
  final windows = binding.quota.windows
      .where((w) => w['aside'] != true)
      .toList();
  for (final window in windows) {
    final amount = pluginWindowRemaining(window);
    final name = windows.length > 1 ? '${window['name'] ?? '额度'} ' : '';
    if (amount != null) {
      values.add(
        '$name${accountPoints(amount)} ${pluginWindowBalance(window)?.unit ?? '单位未知'}',
      );
    } else if (window['used'] is num) {
      values.add('${name}已用 ${accountPoints(window['used'] as num)}%');
    }
  }
  return values.isEmpty ? '未知' : values.join('\n');
}

String modelSourceStatus(PluginModel model, List<PluginModelBinding> bindings) {
  final binding = bindings.first;
  return binding.grant.authorizationRequired
      ? '需要重新授权'
      : !binding.appAllowsModel
      ? '应用未开放此模型'
      : !bindings.any((b) => b.fundingAllowed)
      ? '额度范围受限'
      : !binding.grant.enabled
      ? '未开放模型权限'
      : !model.published
      ? '模型未发布'
      : !bindings.any((b) => b.withinOpeningHours)
      ? '个人套餐当前未开放'
      : !bindings.any((b) => b.available)
      ? '额度已用完或过期'
      : bindings.every((b) => b.status == ModelQuotaStatus.unknown)
      ? '可提供 · 额度待核实'
      : '可提供';
}

class PluginModelAccounts extends StatefulWidget {
  const PluginModelAccounts({
    super.key,
    required this.model,
    this.onOpenAccount,
    this.onReauthorize,
    this.plan,
  });
  final PluginModel model;
  final AccountPlan? plan;
  final ValueChanged<PluginAccount>? onOpenAccount, onReauthorize;
  @override
  State<PluginModelAccounts> createState() => _PluginModelAccountsState();
}

class _PluginModelAccountsState extends State<PluginModelAccounts> {
  final _expanded = <String>{};
  // Keep source rows stable as availability changes.
  final _accountOrder = <String>{};
  late Map<String, List<PluginModelBinding>> _byAccount;
  @override
  void initState() {
    super.initState();
    _index();
  }

  void _index() {
    _byAccount = widget.model.accountsForPlan(widget.plan);
    _accountOrder
      ..retainAll(_byAccount.keys)
      ..addAll(_byAccount.keys);
    _expanded.retainAll(_accountOrder);
  }

  @override
  void didUpdateWidget(PluginModelAccounts oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.model != widget.model || oldWidget.plan != widget.plan)
      _index();
  }

  @override
  Widget build(BuildContext context) => WorkspaceList([
    for (final key in _accountOrder) _account(context, _byAccount[key]!),
    if (widget.plan == null)
      for (final account in widget.model.planRestrictedAccounts)
        WorkspaceRow(
          account.label,
          subtitle: modelSourceName(account.provider),
          end: const WorkspacePill('当前套餐未开放'),
          open: widget.onOpenAccount == null
              ? null
              : () => widget.onOpenAccount!(account),
        ),
    if (_accountOrder.isEmpty &&
        (widget.plan != null || widget.model.planRestrictedAccounts.isEmpty))
      const WorkspaceRow('模型目录暂未提供适配账号。'),
  ]);

  Widget _account(BuildContext context, List<PluginModelBinding> bindings) {
    final binding = bindings.first, account = binding.account;
    final muted = context.theme.typography.body.xs.copyWith(
      color: context.theme.colors.mutedForeground,
    );
    final openAccount = widget.onOpenAccount == null
        ? null
        : () => widget.onOpenAccount!(account);
    final status = modelSourceStatus(widget.model, bindings);
    final app = ManagedApp.forProvider(account.provider);
    final expanded = _expanded.contains(account.key);
    final best = bindings.firstWhere((b) => b.available, orElse: () => binding);
    return Column(
      key: ValueKey(account.key),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        WorkspaceRow(
          account.label,
          open: openAccount,
          marker: app == null
              ? const WorkspaceMarker(FLucideIcons.user)
              : Image.asset(app.iconAsset, width: 30, height: 30),
          subtitle: [
            modelSourceName(account.provider),
            ?account.plan.name,
            '剩余 ${_remaining(best)}',
          ].join(' · '),
          end: Wrap(
            spacing: 5,
            runSpacing: 3,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              WorkspacePill(status, good: bindings.any((b) => b.available)),
              if (binding.grant.authorizationRequired &&
                  widget.onReauthorize != null)
                WorkspaceAction('重新授权', () => widget.onReauthorize!(account)),
              WorkspaceAction(
                expanded ? '收起' : '来源详情',
                () => setState(() {
                  expanded
                      ? _expanded.remove(account.key)
                      : _expanded.add(account.key);
                }),
                link: true,
              ),
            ],
          ),
        ),
        if (expanded)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final b in bindings)
                  Text(
                    [
                      b.nativeId,
                      modelExpiryText(b),
                      if (account.provider == 'zcode')
                        b.giftOnly ? '仅赠送' : '赠送优先，可转套餐',
                    ].join(' · '),
                    style: muted,
                  ),
                Text(
                  account.queriedAt == null
                      ? '额度尚无成功查询记录'
                      : '额度查询于 ${account.queriedAt!.toLocal().toString().substring(0, 16)}',
                  style: muted,
                ),
              ],
            ),
          ),
      ],
    );
  }
}
