import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../engines/types.dart';
import 'config.dart';

/// Client de l'API Fileo (docs/API.md).
class Me {
  Me.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        kind = j['kind'] as String? ?? 'guest',
        email = j['email'] as String?,
        plan = j['plan'] as String? ?? 'guest',
        ads = j['ads'] as bool? ?? true,
        serverUsed = ((j['quotas'] as Map?)?['serverJobs'] as Map?)?['used'] as int? ?? 0,
        serverLimit = ((j['quotas'] as Map?)?['serverJobs'] as Map?)?['limit'] as int? ?? 1,
        rewardCredits = (j['quotas'] as Map?)?['rewardCredits'] as int? ?? 0;
  final String id;
  final String kind;
  final String? email;
  final String plan;
  final bool ads;
  final int serverUsed;
  final int serverLimit;
  final int rewardCredits;
  bool get isPremium => plan == 'premium' || plan == 'lifetime';
  bool get isGoogle => kind == 'google';
  int get serverLeft => (serverLimit - serverUsed).clamp(0, 1 << 30);
}

class ApiError extends ToolError {
  ApiError(super.code, this.status, [super.params]);
  final int status;
}

/// Avancement d'une tâche serveur : l'API l'envoie de 0 à 100, l'écran attend 0 à 1.
double jobRatio(Object? percent) => ((percent as num? ?? 0) / 100).clamp(0, 1).toDouble();

class JobView {
  JobView(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String get status => j['status'] as String? ?? 'queued';
  double get progress => jobRatio(j['progress']);
  int? get queuePosition => j['queuePosition'] as int?;
  String? get watchUrl => j['watchUrl'] as String?;
  String? get error => j['error'] as String?;
  Map<String, dynamic>? get download => j['download'] as Map<String, dynamic>?;
  bool get isFinal => const ['done', 'failed', 'expired'].contains(status);
}

typedef JobUpdate = void Function(String phase, double progress, int? queuePosition);

class Api {
  Api(this._prefs);
  final SharedPreferences _prefs;
  static const _tokenKey = 'fileo.token';
  final _client = http.Client();

  String? get token => _prefs.getString(_tokenKey);
  set token(String? v) => v == null ? _prefs.remove(_tokenKey) : _prefs.setString(_tokenKey, v);

  Future<dynamic> _call(String path, {String method = 'GET', Object? body, bool auth = true, Duration timeout = const Duration(seconds: 30)}) async {
    final headers = <String, String>{if (body != null) 'content-type': 'application/json'};
    if (auth && token != null) headers['authorization'] = 'Bearer $token';
    final req = http.Request(method, Uri.parse('${Config.apiUrl}$path'))..headers.addAll(headers);
    if (body != null) req.body = jsonEncode(body);
    http.Response res;
    try {
      res = await http.Response.fromStream(await _client.send(req).timeout(timeout));
    } on Object {
      throw ApiError('network', 0);
    }
    if (res.statusCode == 204) return null;
    Map<String, dynamic> j;
    try {
      j = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    } on Object {
      j = {};
    }
    if (res.statusCode >= 300) {
      final err = j['error'] as Map<String, dynamic>?;
      if (res.statusCode == 401 && auth) token = null;
      final details = err?['details'];
      throw ApiError(err?['code'] as String? ?? 'generic', res.statusCode, details is Map ? details.cast<String, Object?>() : const {});
    }
    return j;
  }

  Future<Me?> me() async {
    if (token == null) return null;
    try {
      return Me.fromJson(await _call('/v1/me') as Map<String, dynamic>);
    } on ApiError catch (e) {
      if (e.status == 401) return null;
      rethrow;
    }
  }

  Future<Me?> signInGuest() async {
    final r = await _call('/v1/auth/guest', method: 'POST', auth: false, body: {'platform': 'android'}) as Map<String, dynamic>;
    token = r['token'] as String;
    return me();
  }

  Future<Me?> signInGoogle(String idToken) async {
    final r = await _call('/v1/auth/google', method: 'POST', auth: false, body: {'idToken': idToken, 'guestToken': ?token}) as Map<String, dynamic>;
    token = r['token'] as String;
    return me();
  }

  /// Jeton Firebase (adresse confirmée) contre une session Fileo.
  Future<Me?> signInFirebase(String idToken) async {
    final r = await _call('/v1/auth/firebase', method: 'POST', auth: false, body: {'idToken': idToken, 'guestToken': ?token}) as Map<String, dynamic>;
    token = r['token'] as String;
    return me();
  }

  Future<void> deleteAccount() async {
    await _call('/v1/me', method: 'DELETE');
    token = null;
  }

  Future<void> deleteJob(String id) => _call('/v1/jobs/$id', method: 'DELETE');

  /// Outil IA sans fichier stocké : `{text, options}` (résumé, traduction) ou `{audio}` (MP3 en base64).
  /// Réponse : `{text}`, plus `srt`, `language`, `duration` pour la transcription.
  Future<Map<String, dynamic>> runAi(String tool, Map<String, Object?> payload) async =>
      await _call('/v1/ai/run', method: 'POST', body: {'tool': tool, ...payload}, timeout: const Duration(minutes: 4)) as Map<String, dynamic>;

  /// Envoie le fichier, lance la tâche, attend le résultat et l'écrit dans [outDir].
  Future<({JobView job, File file})> runServerJob({
    required String tool,
    required File input,
    required String mime,
    required Map<String, Object?> options,
    required Directory outDir,
    required JobUpdate onUpdate,
    required bool Function() cancelled,
  }) async {
    final size = await input.length();
    final created = await _call('/v1/jobs', method: 'POST', body: {
      'tool': tool,
      'options': options,
      'input': {'mime': mime, 'size': size},
    }) as Map<String, dynamic>;
    final up = created['upload'] as Map<String, dynamic>;
    await _upload(up['url'] as String, (up['headers'] as Map).cast<String, String>(), input, size, (p) => onUpdate('upload', p, null));
    if (cancelled()) throw ToolError('cancelled');
    var job = JobView(await _call('/v1/jobs/${created['id']}/start', method: 'POST') as Map<String, dynamic>);
    job = await _wait(job, onUpdate, cancelled);
    final dl = job.download;
    if (job.status != 'done' || dl == null) throw ApiError(job.error ?? 'engine_error', 500);
    final res = await _client.send(http.Request('GET', Uri.parse(dl['url'] as String)));
    if (res.statusCode >= 300) throw ApiError('generic', res.statusCode);
    final name = _nameFromHeader(res.headers['content-disposition']) ?? 'result';
    final out = File('${outDir.path}/$name');
    final sink = out.openWrite();
    await res.stream.pipe(sink);
    return (job: job, file: out);
  }

  String? _nameFromHeader(String? cd) {
    if (cd == null) return null;
    final star = RegExp(r"filename\*=UTF-8''([^;]+)").firstMatch(cd);
    if (star != null) return Uri.decodeComponent(star[1]!).replaceAll('/', '_');
    final plain = RegExp(r'filename="?([^";]+)"?').firstMatch(cd);
    return plain?[1]?.replaceAll('/', '_');
  }

  Future<void> _upload(String url, Map<String, String> headers, File f, int size, void Function(double) onProgress) async {
    final req = http.StreamedRequest('PUT', Uri.parse(url))
      ..headers.addAll(headers)
      ..contentLength = size;
    var sent = 0;
    final done = _client.send(req);
    await for (final chunk in f.openRead()) {
      req.sink.add(chunk);
      sent += chunk.length;
      onProgress(sent / size);
    }
    await req.sink.close();
    final res = await done;
    if (res.statusCode >= 300) throw ApiError('generic', res.statusCode);
  }

  Future<JobView> _wait(JobView job, JobUpdate onUpdate, bool Function() cancelled) async {
    if (job.isFinal) return job;
    if (job.watchUrl != null) {
      try {
        final ch = WebSocketChannel.connect(Uri.parse(job.watchUrl!.replaceFirst(RegExp('^http'), 'ws')));
        await for (final raw in ch.stream.timeout(const Duration(minutes: 20))) {
          final m = jsonDecode(raw as String) as Map<String, dynamic>;
          final st = m['status'] as String? ?? '';
          onUpdate(st == 'queued' ? 'queued' : 'running', jobRatio(m['progress']), m['queuePosition'] as int?);
          if (const ['done', 'failed', 'expired'].contains(st) || cancelled()) break;
        }
        await ch.sink.close();
      } on Object {
        // Sondage en secours.
      }
    }
    while (true) {
      if (cancelled()) throw ToolError('cancelled');
      final j = JobView(await _call('/v1/jobs/${job.id}') as Map<String, dynamic>);
      if (j.isFinal) return j;
      onUpdate(j.status == 'queued' ? 'queued' : 'running', j.progress, j.queuePosition);
      await Future<void>.delayed(const Duration(seconds: 2));
    }
  }
}
