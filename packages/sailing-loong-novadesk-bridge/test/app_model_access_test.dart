import 'package:flutter_test/flutter_test.dart';

import '../lib/app_model_access.dart';
import '../lib/plugin_accounts.dart';

void main() {
  PluginAccount member({String? error, bool catalogObserved = true}) =>
      PluginAccount(
        key: 'app#x',
        facts: {'provider': 'app'},
        active: true,
        models: [],
        catalogObserved: catalogObserved,
        error: error,
      );
  test('pending catalog, unavailable session and an empty observed catalog have distinct labels', () {
    expect(
      appModelAccess({'app'}, [], catalogReady: false).summary,
      '正在读取模型目录',
    );
    expect(
      appModelAccess(
        {'app'},
        [member(error: 'authorization_required')],
        catalogReady: true,
      ).summary,
      '需要重新授权',
    );
    expect(
      appModelAccess({'app'}, [member()], catalogReady: true).summary,
      '账号未返回可开放的型号',
    );
  });
}
