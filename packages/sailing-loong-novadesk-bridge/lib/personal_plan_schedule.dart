enum PersonalPlanMode { closed, allDay, daily }

/// Daily admission hours for a personal Coding Plan, in Beijing time (UTC+8).
class PersonalPlanSchedule {
  const PersonalPlanSchedule._(this.mode, this.startMinute, this.endMinute);
  const PersonalPlanSchedule.closed()
    : this._(PersonalPlanMode.closed, null, null);
  const PersonalPlanSchedule.allDay()
    : this._(PersonalPlanMode.allDay, null, null);

  factory PersonalPlanSchedule.daily({
    required int startMinute,
    required int endMinute,
  }) {
    if (!_validWindow(startMinute, endMinute)) {
      throw ArgumentError('Expected two distinct minutes within one day.');
    }
    return PersonalPlanSchedule._(
      PersonalPlanMode.daily,
      startMinute,
      endMinute,
    );
  }

  factory PersonalPlanSchedule.fromJson(Object? value) => switch (value) {
    {'mode': 'allDay'} => const PersonalPlanSchedule.allDay(),
    {'mode': 'daily', 'startMinute': int start, 'endMinute': int end}
        when _validWindow(start, end) =>
      PersonalPlanSchedule.daily(startMinute: start, endMinute: end),
    _ => const PersonalPlanSchedule.closed(),
  };

  final PersonalPlanMode mode;
  final int? startMinute, endMinute;
  static const _beijingOffset = Duration(hours: 8);

  static PersonalPlanSchedule? fromRouting(Map routing) {
    final app = routing['applications']?['zcode'];
    if (app is! Map) return null;
    if (!app.containsKey('personalPlan')) {
      return app['giftOnly'] == true
          ? const PersonalPlanSchedule.closed()
          : null;
    }
    return PersonalPlanSchedule.fromJson(app['personalPlan']);
  }

  @override
  bool operator ==(Object other) =>
      other is PersonalPlanSchedule &&
      mode == other.mode &&
      startMinute == other.startMinute &&
      endMinute == other.endMinute;

  @override
  int get hashCode => Object.hash(mode, startMinute, endMinute);

  static bool _validWindow(int start, int end) =>
      start >= 0 &&
      start < Duration.minutesPerDay &&
      end >= 0 &&
      end < Duration.minutesPerDay &&
      start != end;

  Map<String, Object> toJson() => {
    'mode': mode.name,
    if (mode == PersonalPlanMode.daily) 'startMinute': startMinute!,
    if (mode == PersonalPlanMode.daily) 'endMinute': endMinute!,
  };

  bool allows(DateTime instant) {
    if (mode != PersonalPlanMode.daily) return mode == PersonalPlanMode.allDay;
    final local = instant.toUtc().add(_beijingOffset);
    final minute = local.hour * Duration.minutesPerHour + local.minute;
    final start = startMinute!, end = endMinute!;
    return start < end
        ? start <= minute && minute < end
        : minute >= start || minute < end;
  }

  DateTime? nextChangeAfter(DateTime instant) {
    if (mode != PersonalPlanMode.daily) return null;
    final local = instant.toUtc().add(_beijingOffset);
    final nextMinute = allows(instant) ? endMinute! : startMinute!;
    final midnight = DateTime.utc(
      local.year,
      local.month,
      local.day,
    ).subtract(_beijingOffset);
    final boundary = midnight.add(Duration(minutes: nextMinute));
    return boundary.isAfter(instant)
        ? boundary
        : boundary.add(const Duration(days: 1));
  }

  /// Absolute expiry for the native host. Zero denies a new debit immediately.
  int? spendingDeadline(DateTime instant) =>
      allows(instant) ? nextChangeAfter(instant)?.millisecondsSinceEpoch : 0;
}
