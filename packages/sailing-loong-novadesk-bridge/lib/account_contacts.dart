/// Only these masked display values belong in LoongPass account facts.
class AccountContacts {
  const AccountContacts({this.phone, this.email});
  final String? phone, email;

  static final _mail = RegExp(r'^[^\s@<>]+@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z0-9-]+$');
  static final _mobile = RegExp(r'^1[3-9]\d{9}$');

  static String? maskPhone(Object? value) {
    if (value is! String || value.length > 40) return null;
    var s = value
        .trim()
        .replaceAll(RegExp(r'[\s().-]'), '')
        .replaceAll(RegExp(r'[＊•xX]'), '*');
    if (s.startsWith('+86') || s.startsWith('0086')) {
      s = s.substring(s.startsWith('+') ? 3 : 4);
    }
    final partial = RegExp(r'^(\+?\d{0,5})\*+(\d{0,4})$').firstMatch(s);
    if (partial != null) {
      final prefix = partial[1]!;
      final start = prefix.replaceFirst('+', '');
      final visible = start.substring(0, start.length.clamp(0, 3));
      final end = partial[2]!;
      if (visible.isEmpty && end.isEmpty) return null;
      return '$visible****$end';
    }
    if (_mobile.hasMatch(s)) return '${s.substring(0, 3)}****${s.substring(7)}';
    if (RegExp(r'^\+?[0-9]{7,15}$').hasMatch(s))
      return '****${s.substring(s.length - 4)}';
    return null;
  }

  static String? maskEmail(Object? value) {
    if (value is! String || value.length > 254) return null;
    final s = value.trim();
    if (!_mail.hasMatch(s) || s.toLowerCase().endsWith('@phone.local'))
      return null;
    final parts = s.split('@'), local = parts.first;
    final known = local.split(RegExp(r'[*＊•]+'));
    final head = known.first;
    final tail = known.length > 1
        ? known.last
        : local.length > 5
        ? local
        : '';
    final prefix = head.substring(
      0,
      head.length.clamp(0, local.length > 5 ? 2 : 1),
    );
    final suffix = tail.substring((tail.length - 2).clamp(0, tail.length));
    return '$prefix***$suffix@${parts.last.toLowerCase()}';
  }

  factory AccountContacts.read(Map? profile) {
    final email = profile?['email'];
    final relay =
        email is String && email.toLowerCase().endsWith('@phone.local')
        ? email.split('@').first
        : null;
    return AccountContacts(
      phone: maskPhone(profile?['phone']) ?? maskPhone(relay),
      email: maskEmail(email),
    );
  }

  factory AccountContacts.fromGrant(Map auth) {
    // Opaque account IDs and unmasked numeric nicknames have no phone semantics.
    if (auth['type'] == 'api') return const AccountContacts();
    final metadata = auth['metadata'];
    final explicit = AccountContacts.read({
      'phone': auth['phoneLabel'] ?? auth['phone'],
      'email': auth['email'] ?? (metadata is Map ? metadata['email'] : null),
    });
    var phone = explicit.phone, email = explicit.email;
    for (final name in [auth['name'], auth['cardName'], auth['accountId']]) {
      if (name is! String || name == auth['uid'] && !_mail.hasMatch(name))
        continue;
      final contact = AccountContacts.read({'email': name});
      email ??= contact.email;
      phone ??=
          contact.phone ??
          (name.contains(RegExp(r'[*＊•]')) ? maskPhone(name) : null);
    }
    return AccountContacts(phone: phone, email: email);
  }

  Map<String, String> get fields => {
    if (phone != null) 'phone': phone!,
    if (email != null) 'email': email!,
  };

  factory AccountContacts.manual(String phone, String email) {
    final p = phone.trim(), e = email.trim();
    final tail = RegExp(r'^\d{2,4}$').hasMatch(p);
    final maskedPhone = tail ? '****$p' : maskPhone(p);
    final maskedEmail = maskEmail(e);
    if (p.isNotEmpty && maskedPhone == null)
      throw const FormatException('请输入手机号或 2 至 4 位手机尾号。');
    if (e.isNotEmpty && maskedEmail == null)
      throw const FormatException('请输入有效的邮箱。');
    return AccountContacts(phone: maskedPhone, email: maskedEmail);
  }

  static String redactLabel(String label) {
    final safe = label.replaceAllMapped(
      RegExp(r'[a-zA-Z0-9._%+*＊-]+@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z0-9-]+'),
      (m) {
        final c = AccountContacts.read({'email': m[0]});
        return c.phone ?? c.email ?? '***';
      },
    );
    return safe.replaceAllMapped(
      RegExp(
        r'(?<![a-zA-Z0-9])(?:\+86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?![a-zA-Z0-9])',
      ),
      (m) => maskPhone(m[0])!,
    );
  }

  static String displayLabel(Map facts) {
    final uid = facts['uid'] ?? '';
    final name = redactLabel(facts['label'] ?? uid);
    final official = AccountContacts.read(facts['contacts'] as Map?).fields;
    final manual =
        official.isEmpty && facts['profileStatus'] != 'identity_mismatch'
        ? AccountContacts.read(facts['manualContacts'] as Map?).fields
        : const <String, String>{};
    final parts = <String>[
      if (name.isNotEmpty &&
          (name != uid || official.isEmpty && manual.isEmpty))
        name,
    ];
    for (final field in ['phone', 'email']) {
      final verified = official[field], hint = verified ?? manual[field];
      if (hint != null &&
          !parts.contains(hint) &&
          !(verified != null && parts.any((s) => s.contains(hint)))) {
        parts.add(verified != null ? hint : '$hint（手填）');
      }
    }
    return parts.join(' · ');
  }
}
