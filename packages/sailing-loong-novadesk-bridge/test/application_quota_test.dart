import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loongpass/application_quota_view.dart';

import 'desktop_test_app.dart';

import 'package:loongpass/application_quota.dart';
import 'package:loongpass/credit_expiry_history.dart';
import 'package:loongpass/managed_app.dart';
import 'package:loongpass/plugin_accounts.dart';

void main() {
  final now = DateTime(2026, 12, 4, 9, 42);
  PluginAccount account(
    String key, {
    String? uid,
    String provider = 'workbuddy',
    num? balance,
    num? due,
    DateTime? at,
    bool active = true,
    DateTime? observed,
    Map<String, dynamic>? usage,
  }) => PluginAccount(
    key: key,
    active: active,
    models: [],
    facts: {
      'provider': provider,
      'uid': uid ?? key,
      'realm': 'cn',
      'registrationId': key,
    },
    queriedAt: observed ?? now,
    usage:
        usage ??
        {
          'windows': [
            if (balance != null || at != null)
              {
                if (balance != null) 'balance': balance,
                'unit': 'credits',
                if (at != null) 'runsOutAt': at.toIso8601String(),
                if (due != null) 'runsOut': due,
              },
          ],
        },
  );
  AccountExpiryRecord record(
    int date,
    num? issued,
    num? unused, {
    String provider = 'workbuddy',
    String unit = 'credits',
  }) => (
    provider: provider,
    account: 'synthetic',
    batch: CreditExpiryEvidence(
      DateTime(2026, 12, date),
      unit,
      issued: issued,
      unused: unused,
    ),
  );
  AccountExpiryRecord observed(
    String provider,
    num? issued,
    num? left, {
    String id = 'batch',
    DateTime? time,
    String unit = 'credits',
  }) => (
    provider: provider,
    account: 'synthetic',
    batch: CreditExpiryEvidence(
      DateTime(2026, 12, 3),
      unit,
      sourceId: id,
      observedAt: time ?? DateTime(2026, 12, 2),
      issued: issued,
      remaining: left,
    ),
  );
  test(
    'pre-expiry zero means exhausted, and unchanged balances mean zero usage',
    () {
      for (final app in [ManagedApp.workbuddy, ManagedApp.traeCn]) {
        final p = app.nativeProviders.single;
        ApplicationQuota quota(num n) => ApplicationQuota(
          app,
          [account('a', provider: p)],
          [observed(p, 100, n)],
          now,
        );
        final full = quota(0);
        expect(full.rates, '100%');
        expect(full.rateNote, '到期前观测 · 1 批');
        expect(full.past.single.group.settled, isEmpty);
        expect(full.past.single.group.rate, isNull);
        expect(quota(100).rates, '0%');
      }
    },
  );
  test(
    'only complete, identified pre-expiry observations contribute, per unit',
    () {
      final q = ApplicationQuota(ManagedApp.workbuddy, [], [
        observed('workbuddy', 100, 0),
        observed('workbuddy', 300, 120, id: 'two'),
        observed('workbuddy', 100, 90, time: now),
        observed('workbuddy', 100, 150),
        observed('workbuddy', 100, 40, id: ''),
        observed('workbuddy', null, 40),
        observed('workbuddy', 50, 50, unit: 'tokens'),
      ], now);
      expect(q.rates, 'credits 70% · tokens 0%');
      expect(q.past.first.coverage, '到期前观测 · 2 / 6 批');
    },
  );
  test(
    'Loomy counts settled cycles without folding in last known daily balances',
    () {
      final q = ApplicationQuota(ManagedApp.loomy, [], [
        record(2, 2000, 1975, provider: 'loomy'),
        observed('loomy', 5000, 5000),
        observed('loomy', null, 5000),
      ], now);
      expect(q.rates, '1.25%');
      expect(q.rateNote, '已结算 · 1 / 3 批');
      expect(q.past.single.left, 1975);
      expect(q.past.single.observed, isFalse);
    },
  );
  test('use unrounded amounts in totals and distinguish an empty period from zero use', () {
    final q = ApplicationQuota(
      ManagedApp.workbuddy,
      [account('a', balance: 6282.184), account('b', balance: 0.004)],
      [],
      now,
    );
    expect(q.totals['credits'], closeTo(6282.188, 1e-9));
    expect(quotaAmount(q.totals['credits']!, 'credits'), '6,282.19 Credits');
    expect(q.rates, '—');
    expect(q.rateNote, '暂无到期记录');
  });
  test('nearest amount only includes matching cutoffs, with original units and precision', () {
    final at = DateTime(2026, 12, 4, 14, 30);
    final q = ApplicationQuota(ManagedApp.workbuddy, [
      account('same', at: at, due: 200.004),
      account('also', at: at.toUtc(), due: 184.526),
      account('missing', at: at),
      account('other', usage: {
        'windows': [
          {'runsOutAt': at.toIso8601String(), 'runsOut': 8, 'unit': 'tokens'},
        ],
      }),
      account('later', at: at.add(const Duration(minutes: 1)), due: 90),
      account('tomorrow', at: at.add(const Duration(days: 1)), due: 500),
      account('foreign', provider: 'trae-cn', at: at, due: 9000),
    ], [], now);
    final nearest = q.nearest!;
    expect(nearest.batch.at.isAtSameMomentAs(at), isTrue);
    expect(nearest.partial, isTrue);
    expect(nearest.amounts['credits'], closeTo(384.53, 1e-9));
    expect(nearest.amounts['tokens'], 8);
    expect(q.dueAmounts['credits'], closeTo(974.53, 1e-9));
  });
  test('a date-only grant remains valid through the day, without inventing a time', () {
    final allDay = account('all-day', usage: {
      'windows': [
        {'runsOutAt': '2026-12-04', 'runsOut': 32, 'unit': 'credits'},
      ],
    });
    final hour = account('earlier', at: DateTime(2026, 12, 4, 12), due: 10);
    ApplicationQuota at(DateTime instant) =>
        ApplicationQuota(ManagedApp.workbuddy, [allDay, hour], [], instant);
    expect(at(now).nearest!.amounts, {'credits': 10});
    expect(at(DateTime(2026, 12, 4, 13)).nearest!.batch.dateOnly, isTrue);
    expect(at(DateTime(2026, 12, 5)).nearest, isNull);
  });
  test('official identities, apps, and active windows bound the three absolute values', () {
    final q = ApplicationQuota(
      ManagedApp.workbuddy,
      [
        account('main', balance: 1860.5, at: DateTime(2026, 12, 16), due: 500),
        account(
          'same',
          uid: 'main',
          balance: 3800,
          observed: now.subtract(const Duration(hours: 1)),
        ),
        account('personal', balance: 500),
        account('expired', active: false, balance: 60),
        account('other', provider: 'minimax-code', balance: 9000),
      ],
      [
        record(-2, 400, 150),
        record(2, 600, 100),
        record(-5, 1500, 1500),
        record(5, 600, 0),
        record(3, 2000, 500, provider: 'minimax-code'),
      ],
      now,
    );
    expect(q.balances.length, 3);
    expect(q.confirmed, 2);
    expect(q.totals, {'credits': 2360.5});
    expect(q.week, isEmpty);
    expect(q.next.single.batch.at, DateTime(2026, 12, 16));
    expect(q.dueAmounts, {'credits': 500});
    expect(q.past.single.group.unused, 250);
    expect(q.past.single.count, 2);
    expect(q.rates, '75%');
  });
  test('local seven-day boundaries include today and day six; zero and unknown stay distinct', () {
    final q = ApplicationQuota(
      ManagedApp.workbuddy,
      [
        account(
          'today',
          balance: 150,
          at: now.add(const Duration(seconds: 1)),
          due: 25.25,
        ),
        account(
          'end',
          balance: 600,
          at: DateTime(2026, 12, 10, 23, 59),
          due: 100,
        ),
        account('later', balance: 500, at: DateTime(2026, 12, 11), due: 500),
        account('unknown', at: DateTime(2026, 12, 8)),
      ],
      [record(2, null, 50)],
      now,
    );
    expect(q.week.length, 3);
    expect(q.dueAmounts, {'credits': 125.25});
    expect(q.rates, '—');
    final zero = ApplicationQuota(
      ManagedApp.workbuddy,
      [account('zero', balance: 0)],
      [record(1, 100, 100)],
      now,
    );
    expect(zero.totals, {'credits': 0});
    expect(zero.verifiedZero, isTrue);
    expect(zero.rates, '0%');
    expect(
      ApplicationQuota(
        ManagedApp.workbuddy,
        [account('unknown')],
        [record(1, 0, 0)],
        now,
      ).rates,
      '—',
    );
    expect(
      ApplicationQuota(
        ManagedApp.workbuddy,
        [account('main')],
        [record(1, 100, 0)],
        now,
      ).rates,
      '100%',
    );
  });
  testDesktopWidgets(
    'the application header and its dialog use the same observation and rounded figures',
    (tester) async {
      final quota = ApplicationQuota(
        ManagedApp.workbuddy,
        [
          account(
            'sample',
            balance: 6282.1900003,
            at: DateTime(2027, 1, 5),
            due: 216.7500002,
          ),
        ],
        [observed('workbuddy', 100, 0)],
        now,
      );
      final updates = ValueNotifier(0);
      addTearDown(updates.dispose);
      for (final width in [360.0, 770.0]) {
        await tester.pumpWidget(
          DesktopTestApp(
            home: Center(
              child: SizedBox(
                width: width,
                child: Builder(
                  builder: (context) => ApplicationHomeHeader(
                    app: ManagedApp.workbuddy,
                    actions: const [SizedBox(width: 110, height: 32)],
                    quota: quota,
                    onMetric: (metric) => showApplicationQuota(
                      context,
                      metric,
                      updates: updates,
                      read: () => quota,
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        for (final value in ['6,282.19 Credits', '216.75 Credits', '100%']) {
          final label = find.text(value, findRichText: true);
          expect(label, findsOneWidget);
          expect(tester.getSize(label).height, lessThan(40));
        }
        expect(find.text('到期前观测 · 1 批'), findsOneWidget);
        expect(find.text('待核实'), findsNothing);
        expect(tester.takeException(), isNull);
      }
      await tester.tap(find.byKey(const ValueKey('app-metric-utilization')));
      await tester.pumpAndSettle();
      expect(find.text('观测剩余'), findsOneWidget);
      expect(find.text('0 Credits'), findsOneWidget);
      expect(find.text('到期未用'), findsNothing);
      expect(find.text('到期前剩余 0 Credits'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}
