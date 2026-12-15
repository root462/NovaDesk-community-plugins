import 'package:flutter_test/flutter_test.dart';

import '../lib/credit_amount.dart';

void main() {
  test('credit formatting limits display to two decimals and distinguishes tiny debits from zero', () {
    expect(accountPoints(0.1 + 0.2), '0.3');
    expect(accountPoints(4321.5678), '4321.57');
    expect(accountPoints(6282.1900003), '6282.19');
    expect(accountPoints(216.7500002), '216.75');
    expect(accountPoints(99.999), '100');
    expect(accountPoints(12.30), '12.3');
    expect(accountPoints(0.001), '<0.01');
    expect(accountPoints(-0.0), '0');
    expect(accountPoints(0), '0');
  });
}
