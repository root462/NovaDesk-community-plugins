import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'plugin_model_catalog.dart';
import 'plugin_model_service.dart';
import 'plugin_accounts.dart';
import 'managed_app.dart';
import 'personal_plan_schedule.dart';
import 'personal_plan_schedule_field.dart';
import 'reward_notice.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';

import 'account_plan_labels.dart';
export 'account_plan_labels.dart' show accountFundsLabel;

class ApplicationModelRule extends StatelessWidget {
  const ApplicationModelRule(
    this.service,
    this.provider,
    this.model, {
    super.key,
  });
  final PluginModelService service;
  final String provider;
  final PluginModel model;
  @override
  Widget build(BuildContext context) {
    final allowed = service.allowsModel(provider, model.id);
    final app = ManagedApp.forProvider(provider);
    final name = app == null
        ? provider
        : '${app.navigationLabel} · ${app.region}';
    return _PolicyButton(allowed ? '停止此应用提供' : '开放应用模型', (context) async {
      final ok = await confirmWorkspaceChange(
        context,
        '$name · ${model.name}',
        allowed
            ? '此应用所有账号都将停止提供 ${model.name}。'
            : '此应用已启用模型调用的适配账号可提供 ${model.name}，以后添加的账号也遵循此设置。',
        '保存应用范围',
      );
      if (ok) await service.setAppModel(provider, model.id, !allowed);
    }, link: allowed);
  }
}

class ApplicationFundingRule extends StatelessWidget {
  const ApplicationFundingRule(
    this.service, {
    super.key,
    this.openSettings,
    this.openPolicy,
  });
  final PluginModelService service;
  final VoidCallback? openSettings, openPolicy;
  static const startPlanNotice =
      'Start Plan 仅限官方 ZCode 客户端使用。将体验额度转接到其他工具会导致体验套餐被暂停。';
  @override
  Widget build(BuildContext context) {
    final hours =
        service.personalPlanSchedule ?? const PersonalPlanSchedule.allDay();
    final status = personalPlanSummary(hours, open: service.personalPlanOpen);
    final members = service.grants
        .map((g) => g.account)
        .where((a) => a.provider == 'zcode')
        .toList();
    if (openSettings != null)
      return WorkspaceList([
        WorkspaceRow(
          '模型调用可用额度',
          subtitle: '个人套餐 · $status',
          marker: const WorkspaceMarker(FLucideIcons.wallet),
          end: WorkspaceAction('调整时段', openSettings, link: true),
        ),
      ]);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const WorkspaceSectionTitle('模型调用可用额度'),
        LayoutBuilder(
          builder: (context, box) {
            final notice = WorkspaceGroup(
              children: [
                RewardNotice(
                  noticeLabel: 'Start Plan 使用限制',
                  noticeMessage: startPlanNotice,
                  builder: (icon) => Row(
                    children: [
                      Text(
                        'Start Plan',
                        style: context.theme.typography.body.md,
                      ),
                      const SizedBox(width: 5),
                      icon,
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                const Text(startPlanNotice),
                if (openPolicy != null)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: WorkspaceAction('查看官方说明', openPolicy, link: true),
                  ),
              ],
            );
            final personal = WorkspaceGroup(
              children: [
                PersonalPlanScheduleField(
                  schedule: hours,
                  onSave: service.setPersonalPlanSchedule,
                ),
              ],
            );
            return box.maxWidth >= 640
                ? Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: notice),
                      const SizedBox(width: 12),
                      Expanded(child: personal),
                    ],
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [notice, const SizedBox(height: 10), personal],
                  );
          },
        ),
        const WorkspaceSectionTitle('对账号的影响'),
        WorkspaceList([
          for (final a in members)
            WorkspaceRow(
              a.label,
              subtitle: a.zcodeGiftOnly ? '此账号单独限用赠送' : '跟随应用规则',
              marker: Image.asset(
                ManagedApp.zcode.iconAsset,
                width: 24,
                height: 24,
              ),
              end: Wrap(
                spacing: 6,
                children: [
                  WorkspacePill(
                    accountFundsLabel(service, giftOnly: a.zcodeGiftOnly),
                  ),
                  AccountFundingChoice(service, a),
                ],
              ),
            ),
          if (members.isEmpty) const WorkspaceRow('尚未保存 ZCode 账号。'),
        ]),
      ],
    );
  }
}

class AccountGrantAction extends StatelessWidget {
  const AccountGrantAction(this.service, this.grant, {super.key});
  final PluginModelService service;
  final PluginModelGrant grant;
  @override
  Widget build(BuildContext context) {
    if (grant.authorizationRequired && !grant.enabled)
      return const WorkspacePill('需要重新授权');
    final a = grant.account;
    return _PolicyButton(grant.enabled ? '停用模型调用' : '启用模型调用', (ctx) async {
      if (await confirmWorkspaceChange(
        ctx,
        grant.enabled ? '关闭本机模型权限' : '开放账号模型权限',
        grant.enabled
            ? '${a.label} 将暂停提供模型。'
            : '${a.label} 将按应用允许范围提供当前及以后适配的模型。',
        '确认',
      )) {
        await service.enableRegistrations({a.registration}, !grant.enabled);
      }
    });
  }
}

class AccountFundingChoice extends StatelessWidget {
  const AccountFundingChoice(this.service, this.account, {super.key});
  final PluginModelService service;
  final PluginAccount account;
  @override
  Widget build(BuildContext context) => _PolicyButton(
    account.zcodeGiftOnly ? '改用应用额度规则' : '此账号仅用赠送',
    (ctx) async {
      if (account.zcodeGiftOnly &&
          !service.giftOnlyForApp('zcode') &&
          !await confirmWorkspaceChange(
            ctx,
            '${account.label} 跟随应用',
            '此账号将按应用设置的开放时间使用已有个人套餐。',
            '跟随应用',
          ))
        return;
      await service.accounts.setZcodeGiftOnly(account, !account.zcodeGiftOnly);
    },
    link: true,
  );
}

class _PolicyButton extends StatefulWidget {
  const _PolicyButton(this.label, this.action, {this.link = false});
  final bool link;
  final String label;
  final Future<void> Function(BuildContext) action;
  @override
  State<_PolicyButton> createState() => _PolicyButtonState();
}

class _PolicyButtonState extends State<_PolicyButton> {
  bool busy = false, failed = false;
  Future<void> run() async {
    if (busy) return;
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      await widget.action(context);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => WorkspaceAction(
    failed ? '保存失败，重试' : widget.label,
    busy ? null : run,
    link: widget.link,
  );
}
