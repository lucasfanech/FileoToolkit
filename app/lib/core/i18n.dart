import 'dart:convert';

import 'package:flutter/services.dart';

/// Les 15 langues de Fileo Toolkit, mêmes codes que le site (packages/i18n).
class Lang {
  const Lang(this.code, this.native, this.rtl);
  final String code;
  final String native;
  final bool rtl;
}

const langs = <Lang>[
  Lang('en', 'English', false),
  Lang('zh', '中文', false),
  Lang('hi', 'हिन्दी', false),
  Lang('es', 'Español', false),
  Lang('fr', 'Français', false),
  Lang('ar', 'العربية', true),
  Lang('bn', 'বাংলা', false),
  Lang('pt', 'Português', false),
  Lang('ru', 'Русский', false),
  Lang('ur', 'اردو', true),
  Lang('id', 'Bahasa Indonesia', false),
  Lang('de', 'Deutsch', false),
  Lang('ja', '日本語', false),
  Lang('tr', 'Türkçe', false),
  Lang('vi', 'Tiếng Việt', false),
];

Lang langOf(String code) => langs.firstWhere((l) => l.code == code, orElse: () => langs.first);

/// Choisit la langue du système si elle fait partie des 15, sinon l'anglais.
String pickLang(Iterable<String> preferred) {
  for (final p in preferred) {
    final base = p.toLowerCase().split(RegExp('[-_]')).first;
    if (langs.any((l) => l.code == base)) return base;
  }
  return 'en';
}

/// Textes de l'interface : un fichier JSON par langue, repli sur l'anglais.
class Strings {
  Strings(this.code, this._d, this._en);
  final String code;
  final Map<String, String> _d;
  final Map<String, String> _en;

  static Map<String, String>? _enCache;

  static Future<Strings> load(String code) async {
    _enCache ??= await _read('en');
    final d = code == 'en' ? _enCache! : await _read(code).catchError((_) => <String, String>{});
    return Strings(code, d, _enCache!);
  }

  static Future<Map<String, String>> _read(String code) async {
    final raw = await rootBundle.loadString('assets/i18n/$code.json');
    return (jsonDecode(raw) as Map<String, dynamic>).map((k, v) => MapEntry(k, v as String));
  }

  bool has(String key) => _d.containsKey(key) || _en.containsKey(key);

  String call(String key, [Map<String, Object?> params = const {}]) {
    var s = _d[key] ?? _en[key] ?? key;
    if (params.isNotEmpty) {
      s = s.replaceAllMapped(RegExp(r'\{(\w+)\}'), (m) => params.containsKey(m[1]) ? '${params[m[1]]}' : m[0]!);
    }
    return s;
  }
}
