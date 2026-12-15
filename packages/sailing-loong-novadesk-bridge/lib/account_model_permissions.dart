import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'model_access_controls.dart';
import 'plugin_accounts.dart';
import 'plugin_model_accounts.dart' show modelSourceStatus;
import 'plugin_model_service.dart';
import 'workspace_rows.dart';

class AccountModelPermissions extends StatelessWidget {
  const AccountModelPermissions({
    super.key,
    required this.service,
    required this.account,
    this.openModel,
    this.openAppModels,
  });
  final PluginModelService service;
  final PluginAccount account;
  final ValueChanged<String>? openModel;
  final VoidCallback? openAppModels;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: service,
    builder: (ctx, _) {
      final grant = service.grants
          .where((g) => g.account.registration == account.registration)
          .firstOrNull;
      if (grant == null) return const Text('账号授权已变化。');
      final models = service.catalog.where(
        (m) =>
            m.official &&
            (m.restrictedFor(account) ||
                m.bindings.any(
                  (b) => b.account.registration == account.registration,
                )),
      );
      final plan = account.plans
          .map((p) => p.name)
          .whereType<String>()
          .toSet()
          .join('、');
      final isZcode = account.provider == 'zcode';
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          WorkspaceList([
            WorkspaceRow(
              '用于本机模型',
              marker: const WorkspaceMarker(FLucideIcons.keyRound),
              subtitle: grant.enabled ? '按应用开放范围提供模型' : '未启用模型调用',
              end: AccountGrantAction(service, grant),
            ),
          ]),
          const WorkspaceSectionTitle('这个账号可用的额度'),
          WorkspaceList([
            WorkspaceRow(
              '官方已核实的权益',
              subtitle: plan.isNotEmpty ? plan : '尚无已核实的套餐资料',
              marker: const WorkspaceMarker(FLucideIcons.wallet),
            ),
          ]),
          if (isZcode) ...[
            WorkspaceList([
              WorkspaceRow(
                account.zcodeGiftOnly ? '此账号仅用赠送额度' : '账号额度跟随应用',
                subtitle:
                    '应用额度范围 · ${accountFundsLabel(service)}',
                marker: const WorkspaceMarker(FLucideIcons.userRound),
                end: AccountFundingChoice(service, account),
              ),
            ]),
          ],
          WorkspaceSectionTitle(
            '应用模型与账号权益',
            action: openAppModels == null ? null : '管理开放模型',
            onAction: openAppModels,
          ),
          WorkspaceList([
            for (final m in models)
              Builder(
                builder: (ctx) {
                  final bindings = m.bindings
                      .where(
                        (b) => b.account.registration == account.registration,
                      )
                      .toList();
                  return WorkspaceRow(
                    m.name,
                    marker: const WorkspaceMarker(FLucideIcons.layers),
                    open: openModel == null ? null : () => openModel!(m.id),
                    subtitle: m.restrictedFor(account)
                        ? '当前套餐未开放'
                        : modelSourceStatus(m, bindings),
                  );
                },
              ),
            if (models.isEmpty) const WorkspaceRow('暂无已核实的适配模型。'),
          ]),
        ],
      );
    },
  );
}
