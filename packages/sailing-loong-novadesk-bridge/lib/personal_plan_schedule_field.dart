import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'personal_plan_schedule.dart';
import 'select_field_semantics.dart';
import 'workspace_controls.dart';

class PersonalPlanScheduleField extends StatefulWidget {
  const PersonalPlanScheduleField({
    super.key,
    required this.schedule,
    required this.onSave,
  });

  final PersonalPlanSchedule schedule;
  final Future<void> Function(PersonalPlanSchedule) onSave;

  @override
  State<PersonalPlanScheduleField> createState() =>
      _PersonalPlanScheduleFieldState();
}

class _PersonalPlanScheduleFieldState extends State<PersonalPlanScheduleField> {
  late PersonalPlanMode mode;
  late PersonalPlanSchedule saved;
  FTime? start, end;
  bool busy = false, failed = false;

  void _load(PersonalPlanSchedule value) {
    saved = value;
    mode = value.mode;
    start = _time(value.startMinute) ?? const FTime(21);
    end = _time(value.endMinute) ?? const FTime(6);
    failed = false;
  }

  static FTime? _time(int? minute) =>
      minute == null ? null : FTime(minute ~/ 60, minute % 60);
  static int _minutes(FTime time) => time.hour * 60 + time.minute;

  @override
  void initState() {
    super.initState();
    _load(widget.schedule);
  }

  @override
  void didUpdateWidget(covariant PersonalPlanScheduleField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.schedule != widget.schedule) _load(widget.schedule);
  }

  PersonalPlanSchedule? get draft => switch (mode) {
    PersonalPlanMode.closed => const PersonalPlanSchedule.closed(),
    PersonalPlanMode.allDay => const PersonalPlanSchedule.allDay(),
    PersonalPlanMode.daily when start != null && end != null && start != end =>
      PersonalPlanSchedule.daily(
        startMinute: _minutes(start!),
        endMinute: _minutes(end!),
      ),
    _ => null,
  };

  Future<void> _save(PersonalPlanSchedule value) async {
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      if ((saved.mode == PersonalPlanMode.closed &&
                  value.mode != PersonalPlanMode.closed ||
              saved.mode == PersonalPlanMode.daily &&
                  value.mode == PersonalPlanMode.allDay) &&
          !await confirmWorkspaceChange(
            context,
            '允许使用个人套餐',
            '跟随应用规则的账号可以在所选开放时间内消耗已有个人套餐。',
            '确认开放',
          ))
        return;
      await widget.onSave(value);
      if (mounted) setState(() => saved = value);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final value = draft;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FSelect<PersonalPlanMode>(
          label: const Text('个人套餐'),
          builder: selectFieldSemantics,
          enabled: !busy,
          items: const {
            '不开放': PersonalPlanMode.closed,
            '全天开放': PersonalPlanMode.allDay,
            '按时段开放': PersonalPlanMode.daily,
          },
          control: FSelectControl.lifted(
            value: mode,
            onChange: (next) {
              if (next != null) setState(() => mode = next);
            },
          ),
        ),
        if (mode == PersonalPlanMode.daily) ...[
          const SizedBox(height: 12),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: FTimeField(
                  label: const Text('开始时间'),
                  hour24: true,
                  enabled: !busy,
                  control: FTimeFieldControl.lifted(
                    time: start,
                    onChange: (time) => setState(() => start = time),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FTimeField(
                  label: Text(
                    start != null && end != null && end! < start!
                        ? '次日结束时间'
                        : '结束时间',
                  ),
                  hour24: true,
                  enabled: !busy,
                  control: FTimeFieldControl.lifted(
                    time: end,
                    onChange: (time) => setState(() => end = time),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            start != null && start == end
                ? '起止时间相同，全日使用请选择「全天开放」。'
                : '每天 · 北京时间（UTC+8）',
            style: context.theme.typography.body.xs,
          ),
        ],
        const SizedBox(height: 10),
        FButton(
          size: FButtonSizeVariant.sm,
          mainAxisSize: MainAxisSize.min,
          onPress: busy || value == null || value == saved
              ? null
              : () => _save(value),
          child: Text(failed ? '保存失败，重试' : '保存'),
        ),
      ],
    );
  }
}
