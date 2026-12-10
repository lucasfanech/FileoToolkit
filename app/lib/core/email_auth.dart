import 'dart:convert';

import 'package:http/http.dart' as http;

import '../engines/types.dart';
import 'config.dart';

/// Connexion e-mail et mot de passe avec Firebase Auth, par son API REST (pas de SDK natif).
/// Firebase garde les mots de passe et envoie les e-mails ; l'API Fileo échange ensuite
/// le jeton Firebase (adresse confirmée) contre sa propre session.
class EmailAuth {
  static const _base = 'https://identitytoolkit.googleapis.com/v1/accounts:';

  static bool get available => Config.firebaseApiKey.isNotEmpty;

  static Future<Map<String, dynamic>> _post(String method, Map<String, Object?> body, String lang) async {
    http.Response res;
    try {
      res = await http
          .post(Uri.parse('$_base$method?key=${Config.firebaseApiKey}'),
              headers: {'content-type': 'application/json', 'x-firebase-locale': lang}, body: jsonEncode(body))
          .timeout(const Duration(seconds: 20));
    } on Object {
      throw ToolError('network');
    }
    Map<String, dynamic> j;
    try {
      j = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    } on Object {
      j = {};
    }
    if (res.statusCode >= 300) {
      final msg = ((j['error'] as Map?)?['message'] as String? ?? '').split(' ').first;
      throw ToolError(switch (msg) {
        'EMAIL_EXISTS' => 'auth_email_exists',
        'INVALID_EMAIL' || 'MISSING_EMAIL' => 'auth_invalid_email',
        'TOO_MANY_ATTEMPTS_TRY_LATER' => 'rate_limited',
        'INVALID_LOGIN_CREDENTIALS' || 'INVALID_PASSWORD' || 'EMAIL_NOT_FOUND' || 'USER_DISABLED' || 'MISSING_PASSWORD' => 'auth_invalid',
        _ when msg.startsWith('WEAK_PASSWORD') => 'auth_weak_password',
        _ => 'generic',
      });
    }
    return j;
  }

  /// Crée le compte et envoie le lien de confirmation. Renvoie le jeton Firebase.
  static Future<String> signUp(String email, String password, String lang) async {
    final r = await _post('signUp', {'email': email, 'password': password, 'returnSecureToken': true}, lang);
    final token = r['idToken'] as String;
    await sendVerification(token, lang);
    return token;
  }

  static Future<String> signIn(String email, String password, String lang) async {
    final r = await _post('signInWithPassword', {'email': email, 'password': password, 'returnSecureToken': true}, lang);
    return r['idToken'] as String;
  }

  static Future<void> sendVerification(String idToken, String lang) =>
      _post('sendOobCode', {'requestType': 'VERIFY_EMAIL', 'idToken': idToken}, lang);

  static Future<void> sendPasswordReset(String email, String lang) =>
      _post('sendOobCode', {'requestType': 'PASSWORD_RESET', 'email': email}, lang);
}
