import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'background_json.dart';

import 'package:flutter/foundation.dart';

import 'novadesk_connection.dart';
import 'model_names.dart';
import 'official_model_directory.dart';

DateTime usageDate(DateTime value) {
  final local = value.toLocal();
  return DateTime(local.year, local.month, local.day);
}

String _isoDay(DateTime day) => day.toIso8601String().split('T').first;

class CallTotals {
  const CallTotals(this.calls, this.failed, this.input, this.output);
  final int calls, failed, input, output;

  factory CallTotals.fromJson(Map row) {
    int number(String key) {
      final n = row[key];
      if (n is int && n >= 0) return n;
      throw const FormatException('Incomplete NovaDesk totals');
    }

    return CallTotals(
      number('calls'),
      number('errors'),
      number('input'),
      number('output'),
    );
  }
}

typedef UsageHour = ({DateTime at, CallTotals totals});
typedef RecentCall = ({
  DateTime at,
  String account,
  String model,
  bool failed,
  bool canceled,
  num? credits,
});

class LedgerCall {
  const LedgerCall(
    this.at,
    this.model,
    this.account,
    this.requested,
    this.input,
    this.output,
    this.finalAttempt,
    this.status,
    this.credits,
    this.client, {
    this.failureReason,
  });
  final DateTime at;
  final String model, account, requested, status, client;
  final int input, output;
  final bool finalAttempt;
  final String? failureReason;
  final num? credits;

  static String? _failureReason(Map row, String account) {
    final status = row['status'];
    final text = row['err'] is String
        ? (row['err'] as String).toLowerCase()
        : '';
    if (status == 499 ||
        row['canceled'] == true ||
        (text.isEmpty && (status is! int || status < 400)))
      return null;
    final fallback = status is int && status >= 400 ? 'HTTP $status' : '上游请求失败';
    if (text.contains('model_quota_unavailable')) return '账号没有适用额度';
    if (text.contains('catalog_pending')) return '本机尚在读取该账号的模型目录';
    if (text.contains('catalog_unavailable')) return '本机未能读取模型目录';
    if (text.contains('econnrefused') || text.contains('connection refused'))
      return '模型服务连接被拒绝';
    if (text.contains('too many plugin calls') ||
        text.contains('host_busy') ||
        text.contains('account_busy'))
      return '插件或账号的并发已满';
    if (text.contains('response_timeout') || text.contains('timed out'))
      return '等待上游响应超时';
    if (text.contains('grant_unavailable')) return '本机账号授权已失效';
    if (text.contains('invalid_native_request')) return '请求与该账号的模型或接口不匹配';
    if (account.split('#').first == 'zcode' &&
        ((text.contains('did not stream') &&
                text.contains('"code":0') &&
                text.contains('"logid"')) ||
            text.contains('client version'))) {
      return 'ZCode 拒绝了客户端版本';
    }
    if (text.contains('insufficient balance') ||
        text.contains('active limited quota') ||
        text.contains('额度已用尽'))
      return '上游账号额度不足';
    if (text.contains('not a multimodal model')) return '上游本次选中的模型不支持图片';
    if (text.contains('whole output spent on reasoning') ||
        text.contains('whole output went on reasoning')) {
      return '思考用尽输出额度，未返回正文';
    }
    if (text.contains('too many requests') || text.contains('频率限制')) {
      return '上游限制了请求频率';
    }
    if (text.contains('模型服务当前繁忙')) return '上游模型服务繁忙';
    if (status == 429) return '上游限流或额度受限（HTTP 429）';
    if (text.contains('no_provider_error') || text.contains('模型服务暂时不可用'))
      return '上游暂无可用的模型服务';
    if (text.contains('native_runtime_unavailable')) return '本机原生插件未能完成请求';
    return fallback;
  }

  static String _decodeAccount(String text) {
    try {
      return Uri.decodeComponent(text);
    } on FormatException {
      return '';
    } on ArgumentError {
      return '';
    }
  }

  static LedgerCall? parse(
    Map row,
    DateTime day, {
    OfficialModelDirectory? directory,
  }) {
    if (row['provider'] != 'loongpass' ||
        row['rejected'] == true ||
        row['source'] == 'probe' ||
        row['source'] == 'log' ||
        row['source'] == 'reported')
      return null;
    final at = DateTime.tryParse(row['t']?.toString() ?? '')?.toLocal();
    if (at == null || usageDate(at) != day) return null;
    final raw = row['model'] as String? ?? '';
    final served = row['served'] as String? ?? '';
    final nativePath = RegExp(
      r'^(?:loongpass/)?accounts/([^/]+)/([^/]+)/(.+)$',
    );
    final requestPath = nativePath.firstMatch(raw);
    final servedPath = nativePath.firstMatch(served);
    final native = servedPath ?? requestPath;
    bool routeAlias(String id) =>
        id == 'auto' ||
        id.startsWith('auto/') ||
        id.startsWith('group/') ||
        id.startsWith('loongpass/');
    final actual = servedPath?.group(3) ?? served;
    String model = '';
    if (actual.isNotEmpty && !routeAlias(actual)) {
      model =
          officialModelId(native?.group(2) ?? '', {
            'id': actual,
          }, directory: directory) ??
          actual;
    } else if (requestPath != null && served.isEmpty) {
      model =
          officialModelId(requestPath.group(2)!, {
            'id': requestPath.group(3)!,
          }, directory: directory) ??
          '';
    } else if (served.isEmpty && !routeAlias(raw)) {
      model = officialModelId('', {'id': raw}, directory: directory) ?? '';
    }
    final host = row['host'] as String? ?? '';
    final split = host.lastIndexOf(' as ');
    final recorded = row['providerAccount'] as String? ?? '';
    final account = recorded.isNotEmpty
        ? recorded
        : split >= 0
        ? host.substring(split + 4)
        : native == null
        ? ''
        : _decodeAccount(native.group(1)!);
    final credit = row['credits'];
    int tokens(String key) =>
        row[key] is int && row[key] >= 0 ? row[key] as int : 0;
    final status = row['canceled'] == true || row['status'] == 499
        ? '已取消'
        : row['handed_on'] == true
        ? '已转交'
        : ((row['status'] is int && row['status'] >= 400) ||
              (row['err'] is String && row['err'] != ''))
        ? '最终失败'
        : '已完成';
    return LedgerCall(
      at,
      model,
      account,
      row['req'] as String? ?? raw,
      tokens('in'),
      tokens('out'),
      row['handed_on'] != true,
      status,
      credit is num && credit.isFinite && credit >= 0 ? credit : null,
      row['agent'] as String? ?? '',
      failureReason: _failureReason(row, account),
    );
  }
}

class UsageDay {
  UsageDay(
    this.date,
    this.checkedAt,
    this.totals,
    this.hours,
    this.recent, {
    List<LedgerCall> calls = const [],
    this.detailsComplete = false,
  }) : calls = List.unmodifiable(
         [...calls]..sort((a, b) => b.at.compareTo(a.at)),
       ) {
    final counts = <String, int>{};
    LedgerCall? latest;
    var total = 0;
    for (final c in this.calls) {
      if (c.finalAttempt) {
        counts[c.model] = (counts[c.model] ?? 0) + 1;
        total++;
      }
      if (latest == null &&
          c.status == '已完成' &&
          c.model.isNotEmpty &&
          _claude.hasMatch(c.client.replaceAll(_clientSeparator, '')))
        latest = c;
    }
    finalAttempts = total;
    modelCounts = Map.unmodifiable(counts);
    lastClaudeSuccess = latest;
  }
  static final _clientSeparator = RegExp(r'[ _-]');
  static final _claude = RegExp(r'^claude(code)?$', caseSensitive: false);
  late final int finalAttempts;
  late final Map<String, int> modelCounts;
  late final LedgerCall? lastClaudeSuccess;

  static Future<UsageDay> parse(
    DateTime day,
    DateTime checked,
    Map ledger,
    OfficialModelDirectory? directory,
  ) => Isolate.run(
    () => UsageDay.fromLedger(day, checked, ledger, directory: directory),
  );

  final DateTime date, checkedAt;
  final CallTotals totals;
  final List<UsageHour> hours;
  final List<RecentCall> recent;
  final List<LedgerCall> calls;
  final bool detailsComplete;

  factory UsageDay.fromLedger(
    DateTime date,
    DateTime checkedAt,
    Map ledger, {
    OfficialModelDirectory? directory,
  }) {
    final day = _isoDay(date);
    if (ledger['period'] != '$day..$day' ||
        ledger['provider'] != 'loongpass' ||
        ledger['bucket'] != 'hour' ||
        ledger['series'] is! List ||
        ledger['rows'] is! List) {
      throw const FormatException('Unsupported NovaDesk usage response');
    }
    final totals = CallTotals.fromJson(ledger);
    final hours = <UsageHour>[];
    for (final raw in ledger['series']) {
      if (raw is! Map) throw const FormatException();
      final at = DateTime.parse(raw['time'] as String).toLocal();
      if (usageDate(at) != date ||
          (hours.isNotEmpty && !at.isAfter(hours.last.at))) {
        throw const FormatException('Unexpected usage interval');
      }
      hours.add((at: at, totals: CallTotals.fromJson(raw)));
    }
    final nextDay = DateTime(date.year, date.month, date.day + 1);
    if (hours.isEmpty ||
        hours.first.at != date ||
        hours.length != (nextDay.difference(date).inMinutes / 60).ceil() ||
        hours.fold(0, (n, h) => n + h.totals.calls) != totals.calls ||
        hours.fold(0, (n, h) => n + h.totals.input) != totals.input ||
        hours.fold(0, (n, h) => n + h.totals.output) != totals.output ||
        hours.fold(0, (n, h) => n + h.totals.failed) != totals.failed) {
      throw const FormatException('Incomplete usage timeline');
    }
    final calls = <LedgerCall>[];
    final recent = <RecentCall>[];
    for (final row in ledger['rows']) {
      if (row is Map) {
        final call = LedgerCall.parse(row, date, directory: directory);
        if (call != null) calls.add(call);
      }
      if (recent.length >= 6 ||
          row is! Map ||
          row['provider'] != 'loongpass' ||
          row['handed_on'] == true ||
          row['rejected'] == true ||
          row['source'] == 'log' ||
          row['source'] == 'reported')
        continue;
      final model = [
        row['served'],
        row['model'],
      ].whereType<String>().where((s) => s.isNotEmpty).firstOrNull;
      final at = DateTime.tryParse(row['t']?.toString() ?? '')?.toLocal();
      if (at == null || usageDate(at) != date || model == null) continue;
      final canceled = row['canceled'] == true, status = row['status'];
      final credit = row['credits'];
      recent.add((
        credits: credit is num && credit.isFinite && credit >= 0
            ? credit
            : null,
        at: at,
        account: row['providerAccount'] as String? ?? '',
        model: model,
        canceled: canceled,
        failed:
            !canceled &&
            ((status is int && status >= 400) ||
                (row['err'] is String && row['err'] != '')),
      ));
    }
    return UsageDay(
      date,
      checkedAt,
      totals,
      List.unmodifiable(hours),
      List.unmodifiable(recent),
      calls: calls,
      detailsComplete:
          ledger['total'] is int &&
          ledger['total'] == (ledger['rows'] as List).length,
    );
  }
}

/// NovaDesk owns counts, failure semantics and retry folding. Only read this
/// machine's gateway traffic attributed to the LoongPass provider.
class NovaDeskUsage extends ChangeNotifier {
  NovaDeskUsage({
    Future<Uri> Function()? locate,
    DateTime Function()? clock,
    this.directory,
  }) : _locate = locate ?? NovaDeskConnection().localGateway,
       _clock = clock ?? DateTime.now;
  final Future<Uri> Function() _locate;
  final OfficialModelDirectory Function()? directory;
  final DateTime Function() _clock;
  final HttpClient _http = HttpClient();
  final _days = <DateTime, UsageDay>{};
  final _failed = <DateTime>{};
  Timer? _timer;
  bool _closed = false;
  Future<void>? _loading;
  DateTime get today => usageDate(_clock());
  DateTime get now => _clock();
  UsageDay? day(DateTime date) => _days[date];
  LedgerCall? get lastClaudeSuccess {
    for (final date in dates.reversed) {
      final last = day(date)?.lastClaudeSuccess;
      if (last != null) return last;
    }
    return null;
  }

  String modelCallCountLabel(String model) {
    final values = dates.map(day).whereType<UsageDay>().toList();
    final count = values.fold<int>(
      0,
      (sum, d) => sum + (d.modelCounts[model] ?? 0),
    );
    if (values.isEmpty) return '账本未读取';
    final full =
        values.length == dates.length &&
        !dates.any(unavailable) &&
        values.every(
          (d) => d.detailsComplete && d.finalAttempts == d.totals.calls,
        );
    return full ? '$count 次' : '已读 $count 次 · 数据不完整';
  }

  bool unavailable(DateTime date) => _failed.contains(date);
  List<DateTime> get dates {
    final d = today;
    return [for (var i = 6; i >= 0; i--) DateTime(d.year, d.month, d.day - i)];
  }

  void start() {
    if (_timer != null || _closed) return;
    _http.findProxy = (_) => 'DIRECT';
    _http.connectionTimeout = const Duration(seconds: 5);
    _timer = Timer.periodic(
      const Duration(minutes: 3),
      (_) => unawaited(refresh()),
    );
    unawaited(refresh());
  }

  Future<void> refresh() =>
      _loading ??= _refresh().whenComplete(() => _loading = null);
  Future<void> _refresh() async {
    final window = dates.reversed.toList();
    _days.removeWhere((d, _) => !window.contains(d));
    _failed.removeWhere((d) => !window.contains(d));
    try {
      final gateway = await _locate();
      for (final d in window) {
        if (_closed) return;
        final previous = _days[d];
        if (d != window.first &&
            previous != null &&
            !_failed.contains(d) &&
            usageDate(previous.checkedAt).isAfter(d) &&
            _clock().difference(previous.checkedAt) < const Duration(hours: 1))
          continue;
        try {
          final tag = _isoDay(d);
          final uri = gateway.replace(
            path: '/v1/novadesk/usage/requests',
            queryParameters: {
              'period': '$tag..$tag',
              'provider': 'loongpass',
              'via': 'through',
              'computer': 'this',
              'limit': '200',
            },
          );
          final ledger = await _ledger(uri);
          if (_closed) return;
          final snapshot = await UsageDay.parse(
            d,
            _clock(),
            ledger,
            directory?.call(),
          );
          if (_closed) return;
          _days[d] = snapshot;
          _failed.remove(d);
        } catch (_) {
          _failed.add(d);
        }
        if (!_closed) notifyListeners();
      }
    } catch (_) {
      _failed.addAll(window);
      if (!_closed) notifyListeners();
    }
  }

  Future<Map> _ledger(Uri uri) async {
    Future<Map> page(int offset) => _read(
      uri.replace(
        queryParameters: {...uri.queryParameters, 'offset': '$offset'},
      ),
    ).timeout(const Duration(seconds: 12));
    final first = await page(0);
    final rows = first['rows'];
    final total = first['total'];
    if (rows is! List || total is! int || total <= rows.length) return first;
    final initialHead = jsonEncode(rows.firstOrNull);
    final combined = [...rows];
    while (combined.length < total && !_closed) {
      final part = await page(combined.length);
      final more = part['rows'];
      if (part['total'] != total ||
          part['offset'] != combined.length ||
          more is! List ||
          more.isEmpty ||
          more.length + combined.length > total)
        throw const FormatException('Ledger changed during pagination');
      combined.addAll(more);
    }
    final check = await page(0);
    if (check['total'] != total ||
        check['rows'] is! List ||
        jsonEncode((check['rows'] as List).firstOrNull) != initialHead ||
        ['calls', 'input', 'output', 'errors'].any((k) => first[k] != check[k]))
      throw const FormatException('Ledger snapshot changed');
    return {...first, 'rows': combined};
  }

  Future<Map> _read(Uri uri) async {
    final req = await _http.getUrl(uri);
    req.followRedirects = false;
    final res = await req.close();
    if (res.statusCode != HttpStatus.ok) {
      await res.drain<void>();
      throw const FormatException('Usage unavailable');
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in res) {
      if (bytes.length + chunk.length > 4 << 20)
        throw const FormatException('Oversized ledger');
      bytes.add(chunk);
    }
    final data = await decodeJsonBytes(bytes.takeBytes());
    if (data is! Map) throw const FormatException();
    return data;
  }

  @override
  void dispose() {
    _closed = true;
    _timer?.cancel();
    _http.close(force: true);
    super.dispose();
  }
}
