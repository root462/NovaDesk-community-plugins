import 'package:flutter_test/flutter_test.dart';

import '../lib/personal_plan_schedule.dart';

void main() {
  test(
    'night hours admit new requests from 21:00 until 06:00 Beijing time',
    () {
      final schedule = PersonalPlanSchedule.daily(
        startMinute: 1260,
        endMinute: 360,
      );
      final opens = DateTime.utc(2026, 12, 4, 13);
      final midnight = DateTime.utc(2026, 12, 4, 16);
      final closes = DateTime.utc(2026, 12, 4, 22);
      const tick = Duration(microseconds: 1);
      expect(schedule.allows(opens.subtract(tick)), isFalse);
      expect(schedule.nextChangeAfter(opens.subtract(tick)), opens);
      expect(schedule.allows(opens), isTrue);
      expect(schedule.nextChangeAfter(opens), closes);
      expect(schedule.allows(midnight), isTrue);
      expect(schedule.allows(closes.subtract(tick)), isTrue);
      expect(schedule.allows(closes), isFalse);
      expect(schedule.nextChangeAfter(closes), DateTime.utc(2026, 12, 5, 13));
    },
  );

  test(
    'saved daytime hours reopen at the same Beijing time on the next date',
    () {
      final schedule = PersonalPlanSchedule.daily(
        startMinute: 545,
        endMinute: 1050,
      );
      final restored = PersonalPlanSchedule.fromJson(schedule.toJson());
      expect(
        restored.allows(DateTime.parse('2027-01-01T09:04:59+08:00')),
        isFalse,
      );
      expect(
        restored.allows(DateTime.parse('2027-01-01T09:05:00+08:00')),
        isTrue,
      );
      expect(
        restored.allows(DateTime.parse('2027-01-01T17:30:00+08:00')),
        isFalse,
      );
      expect(
        restored.nextChangeAfter(DateTime.utc(2026, 12, 31, 11)),
        DateTime.utc(2027, 1, 1, 1, 5),
      );
    },
  );

  test(
    'closed, all-day and invalid saved policies have unambiguous admission',
    () {
      final now = DateTime.utc(2026, 12, 4);
      expect(
        PersonalPlanSchedule.fromJson(
          const PersonalPlanSchedule.allDay().toJson(),
        ).allows(now),
        isTrue,
      );
      expect(const PersonalPlanSchedule.allDay().nextChangeAfter(now), isNull);
      expect(
        PersonalPlanSchedule.fromJson(
          const PersonalPlanSchedule.closed().toJson(),
        ).allows(now),
        isFalse,
      );
      for (final raw in [
        {'mode': 'daily', 'startMinute': 360, 'endMinute': 360},
        {'mode': 'daily', 'startMinute': -1, 'endMinute': 1440},
        {'mode': 'daily', 'startMinute': '21:00'},
        {'mode': 'unknown'},
        null,
      ]) {
        expect(PersonalPlanSchedule.fromJson(raw).allows(now), isFalse);
      }
      expect(
        () => PersonalPlanSchedule.daily(startMinute: 0, endMinute: 0),
        throwsArgumentError,
      );
    },
  );
}
