part of 'plugin_accounts.dart';

extension PluginAccountContacts on PluginAccounts {
  Future<void> _readAccountProfile(String key, Map expected) async {
    final current = _row(key);
    if (!_active(key, current) ||
        current?['registrationId'] != expected['registrationId'])
      return;
    final now = DateTime.now().toUtc();
    final last = DateTime.tryParse(current?['profileCheckedAt'] ?? '');
    final interval = current?['profileStatus'] == 'unavailable'
        ? const Duration(minutes: 15)
        : const Duration(days: 1);
    if (last != null && now.difference(last) < interval) return;
    Map? profile;
    try {
      profile = await runtime.call('accountProfile', {
        'provider': expected['provider'],
        'account': key,
      }) as Map?;
    } catch (_) {
      // A profile outage must not invalidate a saved login or its last known contact.
    }
    final auth = await _live(key, expected);
    final status = switch (profile?['status']) {
      'verified' when profile?['uid'] == expected['uid'] => 'verified',
      'identity_mismatch' => 'identity_mismatch',
      _ => 'unavailable',
    };
    final contacts = AccountContacts.read(profile);
    await edit((data) {
      final row = data['accounts']?[key];
      if (row is! Map ||
          row['removed'] == true ||
          row['quarantine'] != null ||
          row['registrationId'] != expected['registrationId'])
        return;
      row['profileStatus'] = status;
      row['profileCheckedAt'] = now.toIso8601String();
      if (status == 'verified')
        row['contacts'] = {
          ...AccountContacts.read(row['contacts'] as Map?).fields,
          ...AccountContacts.fromGrant(auth).fields,
          ...contacts.fields,
        };
      if (status == 'identity_mismatch') row.remove('contacts');
    });
  }

  Future<void> saveContactNote(
    AccountRegistration account,
    String phone,
    String email,
  ) {
    final notes = AccountContacts.manual(phone, email).fields;
    return edit((data) {
      final row = data['accounts']?[account.key];
      if (row is! Map ||
          row['removed'] == true ||
          row['registrationId'] != account.id) {
        throw StateError('Account registration changed');
      }
      if (AccountContacts.read(row['contacts'] as Map?).fields.isNotEmpty ||
          row['profileStatus'] == 'identity_mismatch') {
        throw StateError('Account contact changed');
      }
      if (notes.isEmpty) {
        row.remove('manualContacts');
      } else {
        row['manualContacts'] = notes;
      }
    });
  }
}
