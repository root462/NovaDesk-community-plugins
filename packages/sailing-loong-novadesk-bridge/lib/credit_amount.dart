/// Display only. Balances, debits and batch totals retain their original values.
String accountPoints(num value) {
  if (!value.isFinite) return '未知';
  if (value == 0) return '0';
  if (value is int) return value.toString();
  final rounded = value.toStringAsFixed(2);
  if (rounded == '0.00') return '<0.01';
  if (rounded == '-0.00') return '>-0.01';
  return rounded.replaceFirst(RegExp(r'\.?0+$'), '');
}
