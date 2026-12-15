import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';

import '../lib/applications_view_model.dart';
import '../lib/background_json.dart';
import '../lib/credit_expiry_history.dart';
import '../lib/credit_timeline_view_model.dart';
import '../lib/novadesk_usage.dart';
import '../lib/managed_app.dart';
import '../lib/usage_distribution_view_model.dart';
import 'model_workspace_fixture.dart';

class _Usage extends NovaDeskUsage {
  _Usage() : super(clock: () => DateTime(2030, 4, 3, 15));
  final days = <DateTime, UsageDay>{};
  @override
  UsageDay? day(DateTime date) => days[date];
}

void main() {
  test('a burst invalidates the directory once and isolates regional registrations', () async {
    final app = ModelWorkspaceFixture();
    addTearDown(app.dispose);
    final directory = ApplicationsViewModel(app.rewards, app.models);
    addTearDown(directory.dispose);
    var updates = 0;
    directory.addListener(() => updates++);
    final overseas = directory[ManagedApp.minimax];
    expect(overseas.members.single.realm, 'global');
    expect(overseas.quota.totals['credits'], 48);
    expect(directory[ManagedApp.minimaxCn].quota.totals['credits'], 14 * 60);
    final old = overseas.members.single.registration;
    expect(directory.rows.containsKey(old), isTrue);
    app.accounts.accounts.removeLast();
    app.accounts.publishSnapshot();
    app.models.completeCatalog();
    app.accounts.publishSnapshot();
    await Future<void>.value();
    expect(updates, 1);
    expect(directory[ManagedApp.minimax].members, isEmpty);
    expect(directory[ManagedApp.minimaxCn].members.length, 14);
    expect(directory.rows.containsKey(old), isFalse);
    expect(app.accounts.refreshes, 0);
  });

  test('timeline reuses bars and separates dates from exact local hours', () {
    final usage = _Usage(), accounts = WorkspaceFixtureAccounts();
    addTearDown(usage.dispose);
    addTearDown(accounts.dispose);
    final day = DateTime(2030, 4, 2);
    accounts.accounts.clear();
    for (final h in [-1, 0, 1, 23, 24]) {
      accounts.expiryHistory.add((
        account: 'test',
        provider: 'loomy',
        batch: CreditExpiryEvidence(
          h < 0 ? day : DateTime(2030, 4, 2, h),
          'credits',
          unused: 0,
          issued: 50,
          dateOnly: h < 0,
        ),
      ));
    }
    final vm = CreditTimelineViewModel(accounts, usage);
    addTearDown(vm.dispose);
    TimelineSnapshot read(DateTime at) =>
        vm.snapshot(at, hourly: true, source: null, debit: false);
    final snapshot = read(day);
    expect(snapshot.dateOnly.length, 1);
    expect(snapshot.buckets.expand((b) => b.rows).length, 3);
    expect(snapshot.buckets.first.rows.single.batch.at, day);
    expect(snapshot.buckets[1].rows.single.batch.at.hour, 1);
    expect(read(DateTime(2030, 4, 2, 13)).buckets, same(snapshot.buckets));
    accounts.expiryHistory.clear();
    accounts.publishSnapshot();
    expect(read(day).buckets.expand((b) => b.rows), isEmpty);
    expect(read(day).dateOnly, isEmpty);
  });

  test(
    'distribution invalidates when the same day receives a new snapshot',
    () {
      final vm = UsageDistributionViewModel(), usage = _Usage();
      addTearDown(usage.dispose);
      final today = usage.today;
      UsageDistributionSnapshot read() => vm.snapshot(
        usage,
        period: 1,
        date: null,
        hour: null,
        account: null,
        model: null,
        metric: UsageMeasure.calls,
        byAccount: false,
      );
      void publish(int calls) {
        usage.days[today] = UsageDay(
          today,
          usage.now,
          CallTotals(calls, 0, 0, 0),
          const [],
          const [],
        );
      }

      publish(1500);
      final first = read();
      expect(read(), same(first));
      expect(first.total(UsageMeasure.calls), 1500);
      expect(first.ranked.single.key, isEmpty);
      expect(first.ranked.single.value, 1500);
      publish(0);
      expect(read(), isNot(same(first)));
      expect(read().total(UsageMeasure.calls), 0);
      expect(read().ranked, isEmpty);
    },
  );

  test(
    'small and large JSON transports preserve Unicode, numbers and errors',
    () async {
      for (final size in [8, backgroundJsonSize]) {
        final input = {'note': '汉' * size, 'amount': 7571.1900003};
        final text = await encodeDocument(input);
        expect(await decodeJsonText(text), input);
        final bytes = await encodeLargeJsonLine(input);
        expect(bytes.last, 10);
        expect(await decodeJsonBytes(bytes), input);
        await expectLater(
          decodeJsonBytes(utf8.encode('$text?')),
          throwsFormatException,
        );
      }
    },
  );
}
