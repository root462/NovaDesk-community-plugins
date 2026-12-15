import 'dart:math' as math;

import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'plugin_accounts.dart';
import 'plugin_model_service.dart';
import 'plugin_model_catalog.dart';
import 'plugin_model_accounts.dart';
import 'workspace_rows.dart';

class ModelCoverageMatrix extends StatelessWidget {
  const ModelCoverageMatrix({
    super.key,
    required this.service,
    required this.models,
    required this.query,
    this.provider,
    required this.onModel,
    this.onAccount,
  });
  final PluginModelService service;
  final List<PluginModel> models;
  final String query;
  final String? provider;
  final ValueChanged<String> onModel;
  final ValueChanged<PluginAccount>? onAccount;
  @override
  Widget build(BuildContext context) {
    final q = query.trim().toLowerCase();
    final modelMatches = q.isEmpty
        ? <PluginModel>[]
        : models
              .where(
                (m) => [
                  m.name,
                  ...m.bindings.map((b) => b.nativeId),
                ].any((n) => n.toLowerCase().contains(q)),
              )
              .toList();
    final columns = modelMatches.isEmpty ? models : modelMatches;
    final accounts = service.grants
        .map((g) => g.account)
        .where(
          (a) =>
              (provider == null || a.provider == provider) &&
              (q.isEmpty ||
                  (modelMatches.isNotEmpty
                      ? modelMatches.any(
                          (m) =>
                              m.restrictedFor(a) || m.bindingsFor(a).isNotEmpty,
                        )
                      : '${a.label} ${a.uid} ${modelSourceName(a.provider)}'
                            .toLowerCase()
                            .contains(q))),
        )
        .toList();
    if (columns.isEmpty || accounts.isEmpty)
      return const WorkspaceList([WorkspaceRow('没有匹配的账号或模型。')]);
    final c = context.theme.colors;
    final small = context.theme.typography.body.xs.copyWith(
      color: c.mutedForeground,
    );
    final registrations = accounts.map((a) => a.registration).toSet();
    final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
    Widget cell(double w, double h, Widget content, {bool header = false}) =>
        Container(
          width: w,
          height: h,
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
          alignment: Alignment.centerLeft,
          decoration: BoxDecoration(
            color: header ? c.muted : c.background,
            border: Border(bottom: BorderSide(color: c.border)),
          ),
          child: content,
        );
    Widget link(String text, VoidCallback? open, {int maxLines = 2}) =>
        FTappable(
          onPress: open,
          builder: (_, _, _) => Text(
            text,
            maxLines: maxLines,
            overflow: TextOverflow.ellipsis,
            style: context.theme.typography.body.sm.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
        );
    return LayoutBuilder(
      builder: (ctx, b) {
        final lead = math.min(b.maxWidth * .40, 152.0 * scale);
        final width = math.max(
          118.0 * scale,
          (b.maxWidth - lead - 3) / columns.length,
        );
        final h = 58.0 * math.max(1, scale), header = 68.0 * math.max(1, scale);
        return Container(
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            border: Border.all(color: c.border),
            borderRadius: BorderRadius.circular(9),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Column(
                children: [
                  cell(
                    lead,
                    header,
                    Text('来源账号', style: context.theme.typography.body.sm),
                    header: true,
                  ),
                  for (final a in accounts)
                    cell(
                      lead,
                      h,
                      Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          link(
                            a.label,
                            onAccount == null ? null : () => onAccount!(a),
                            maxLines: 1,
                          ),
                          Text(
                            modelSourceName(a.provider),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: small,
                          ),
                        ],
                      ),
                    ),
                ],
              ),
              Container(
                width: 1,
                height: header + h * accounts.length,
                color: c.border,
              ),
              Expanded(
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Column(
                    children: [
                      Row(
                        children: [
                          for (final m in columns)
                            cell(
                              width,
                              header,
                              Column(
                                mainAxisSize: MainAxisSize.min,
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  link(m.name, () => onModel(m.id)),
                                  Text(
                                    '${m.bindings.where((b) => registrations.contains(b.account.registration) && b.available).map((b) => b.account.key).toSet().length} / ${m.listedAccounts.where((a) => registrations.contains(a.registration)).length} 可提供',
                                    style: small,
                                  ),
                                ],
                              ),
                              header: true,
                            ),
                        ],
                      ),
                      for (final a in accounts)
                        Row(
                          children: [
                            for (final m in columns)
                              Builder(
                                builder: (ctx) {
                                  final src = m.bindingsFor(a);
                                  return cell(
                                    width,
                                    h,
                                    src.isEmpty
                                        ? Text(
                                            m.restrictedFor(a)
                                                ? '当前套餐未开放'
                                                : '账号未列出',
                                            style: small,
                                          )
                                        : WorkspacePill(
                                            modelSourceStatus(m, src),
                                            good: src.any((b) => b.available),
                                          ),
                                  );
                                },
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}
