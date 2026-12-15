import 'personal_plan_schedule.dart';
import 'plugin_model_service.dart';

const giftFundsLabel = '仅用赠送额度（含 Start Plan）';
const personalFundsLabel = '个人套餐全天开放';

String accountFundsLabel(PluginModelService? service, {bool giftOnly = false}) {
  if (giftOnly) return giftFundsLabel;
  final hours = service?.personalPlanSchedule;
  if (hours == null) return personalFundsLabel;
  return '个人套餐 · ${personalPlanSummary(hours, open: service!.personalPlanOpen)}';
}

String personalPlanSummary(
  PersonalPlanSchedule schedule, {
  required bool open,
}) {
  if (schedule.mode == PersonalPlanMode.closed) return '不开放';
  if (schedule.mode == PersonalPlanMode.allDay) return '全天开放';
  final minute = open ? schedule.endMinute! : schedule.startMinute!;
  final hour = (minute ~/ 60).toString().padLeft(2, '0');
  final minutes = (minute % 60).toString().padLeft(2, '0');
  return '${open ? '已开放' : '未开放'} · 北京时间 $hour:$minutes ${open ? '关闭' : '开放'}';
}
