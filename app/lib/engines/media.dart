import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:ffmpeg_kit_flutter_new_audio/ffmpeg_kit.dart';
import 'package:ffmpeg_kit_flutter_new_audio/ffmpeg_kit_config.dart';
import 'package:ffmpeg_kit_flutter_new_audio/ffprobe_kit.dart';
import 'package:ffmpeg_kit_flutter_new_audio/return_code.dart';
import 'package:flutter/foundation.dart';

import 'types.dart';

/// Vidéo et audio sur l'appareil : FFmpegKit, variante « audio » (LGPL : LAME, Opus, Vorbis…).
/// La vidéo H.264 passe par l'encodeur matériel Android (MediaCodec), MPEG-4 en secours.
/// WebM (VP9) n'est pas embarqué pour garder l'app légère : il passe par nos serveurs.

double? parseTime(Object? s) {
  if (s == null || '$s'.trim().isEmpty) return null;
  final parts = '$s'.trim().replaceAll(',', '.').split(':').map(double.tryParse).toList();
  if (parts.any((n) => n == null)) return null;
  return parts.fold<double>(0, (acc, n) => acc * 60 + n!);
}

Future<double> durationOf(String path) async {
  final s = await FFprobeKit.getMediaInformation(path);
  return double.tryParse(s.getMediaInformation()?.getDuration() ?? '') ?? 0;
}

/// Lance ffmpeg ; [total] = durée attendue de la sortie (s) pour la progression.
Future<void> _run(List<String> args, double total, Progress p, bool Function() cancelled) async {
  final done = Completer<void>();
  final session = await FFmpegKit.executeWithArgumentsAsync(
    ['-hide_banner', '-y', ...args],
    (s) async {
      final rc = await s.getReturnCode();
      if (ReturnCode.isSuccess(rc)) {
        done.complete();
      } else {
        if (kDebugMode) debugPrint(await s.getAllLogsAsString());
        done.completeError(ToolError(rc?.isValueCancel() == true ? 'cancelled' : 'unprocessable_file'));
      }
    },
    null,
    (stat) {
      if (total > 0) p(math.min(1, stat.getTime() / 1000 / total));
      if (cancelled()) FFmpegKit.cancel();
    },
  );
  final watch = Timer.periodic(const Duration(milliseconds: 400), (t) {
    if (cancelled()) {
      FFmpegKit.cancel(session.getSessionId());
      t.cancel();
    }
  });
  try {
    await done.future;
  } finally {
    watch.cancel();
  }
}

/// Son pour la transcription : MP3 mono 16 kHz 32 kbit/s, limité aux [maxSec] premières secondes
/// (10 min ≈ 2,4 Mo). Whisper n'a pas besoin de plus.
Future<File> speechMp3(InFile f, File out, int maxSec, Progress p, bool Function() cancelled) async {
  final dur = await durationOf(f.file.path);
  final total = dur > 0 ? math.min(dur, maxSec.toDouble()) : maxSec.toDouble();
  await _run(['-t', '$maxSec', '-i', f.file.path, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k', out.path], total, p, cancelled);
  if (!out.existsSync() || out.lengthSync() == 0) throw ToolError('unprocessable_file');
  return out;
}

const videoMime = {'mp4': 'video/mp4', 'mov': 'video/quicktime', 'mkv': 'video/x-matroska', 'webm': 'video/webm', 'avi': 'video/x-msvideo'};

typedef _Audio = ({String ext, String mime, List<String> Function(String? br) args});
final Map<String, _Audio> _audio = {
  'mp3': (ext: 'mp3', mime: 'audio/mpeg', args: (br) => ['-c:a', 'libmp3lame', if (br != null) ...['-b:a', '${br}k'] else ...['-q:a', '2']]),
  'aac': (ext: 'm4a', mime: 'audio/mp4', args: (br) => ['-c:a', 'aac', '-b:a', '${br ?? 192}k']),
  'm4a': (ext: 'm4a', mime: 'audio/mp4', args: (br) => ['-c:a', 'aac', '-b:a', '${br ?? 192}k']),
  'wav': (ext: 'wav', mime: 'audio/wav', args: (_) => ['-c:a', 'pcm_s16le']),
  'flac': (ext: 'flac', mime: 'audio/flac', args: (_) => ['-c:a', 'flac']),
  'ogg': (ext: 'ogg', mime: 'audio/ogg', args: (br) => ['-c:a', 'libvorbis', '-b:a', '${br ?? 160}k']),
  'opus': (ext: 'opus', mime: 'audio/opus', args: (br) => ['-c:a', 'libopus', '-b:a', '${br ?? 128}k']),
};

/// H.264 matériel ; [soft] = MPEG-4 Part 2 (logiciel) si l'appareil n'a pas d'encodeur utilisable.
List<String> _h264(int kbps, {bool soft = false}) => soft
    ? ['-c:v', 'mpeg4', '-b:v', '${kbps}k', '-pix_fmt', 'yuv420p']
    : ['-c:v', 'h264_mediacodec', '-b:v', '${kbps}k', '-pix_fmt', 'yuv420p'];

List<String> _videoCodec(String to, int kbps, {bool soft = false}) => switch (to) {
      'webm' => throw ToolError('unsupported'),
      'avi' => ['-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'libmp3lame', '-q:a', '3'],
      _ => [..._h264(kbps, soft: soft), '-c:a', 'aac', '-b:a', '128k', if (to == 'mp4' || to == 'mov') ...['-movflags', '+faststart']],
    };

/// Débit vidéo raisonnable selon la hauteur de l'image.
int _kbps(int h) => h >= 2000 ? 12000 : h >= 1000 ? 5000 : h >= 700 ? 2800 : 1200;
Future<int> _kbpsFor(String path) async => _kbps((await probe(path)).height);

typedef Probe = ({double duration, bool audio, bool subtitles, int width, int height});

/// Durée, pistes et dimensions affichées (une vidéo de téléphone est souvent stockée couchée, puis tournée).
Future<Probe> probe(String path) async {
  final info = (await FFprobeKit.getMediaInformation(path)).getMediaInformation();
  final streams = info?.getStreams() ?? [];
  bool has(String type) => streams.any((x) => x.getType() == type);
  final v = streams.where((x) => x.getType() == 'video').firstOrNull;
  final w = v?.getWidth() ?? 0, h = v?.getHeight() ?? 0;
  final turned = isTurned(v?.getAllProperties());
  return (duration: double.tryParse(info?.getDuration() ?? '') ?? 0, audio: has('audio'), subtitles: has('subtitle'), width: turned ? h : w, height: turned ? w : h);
}

/// Rotation de 90° ou 270° notée dans la piste (matrice d'affichage ou ancienne balise `rotate`).
bool isTurned(Map<dynamic, dynamic>? stream) {
  num? r;
  for (final d in (stream?['side_data_list'] as List?) ?? const []) {
    if (d is Map && d['rotation'] != null) r = num.tryParse('${d['rotation']}');
  }
  r ??= num.tryParse('${(stream?['tags'] as Map?)?['rotate']}');
  return r != null && r.abs().round() % 180 == 90;
}

/// Sortie exploitable : non vide et, pour une vidéo, avec de vraies images. MediaCodec peut se terminer
/// sans erreur en n'écrivant que le son, ou un MP4 réduit à ses en-têtes.
Future<bool> _valid(File f, {required bool video}) async {
  if (!f.existsSync() || f.lengthSync() == 0) return false;
  final p = await probe(f.path);
  return video ? p.width > 0 && p.height > 0 : p.audio || p.width > 0;
}

/// Écrit [name] dans [dir]. Encodeur matériel indisponible ou refusé (résolution, profil), ou sortie
/// sans image : on refait en MPEG-4 logiciel.
Future<OutFile> _write(Directory dir, String name, String mime, List<String> args, double total, Progress p, bool Function() cancelled) async {
  final file = File('${dir.path}/$name');
  final hw = args.indexOf('h264_mediacodec');
  final video = mime.startsWith('video/');
  try {
    await _run([...args, file.path], total, p, cancelled);
  } on ToolError catch (e) {
    if (e.code == 'cancelled' || hw < 0) rethrow;
  }
  if (hw >= 0 && !await _valid(file, video: video)) {
    final soft = [...args]..[hw] = 'mpeg4';
    await _run([...soft, file.path], total, p, cancelled);
  }
  if (!await _valid(file, video: video)) throw ToolError('unprocessable_file');
  return OutFile(file, name, mime);
}

/// Conteneur de sortie quand la vidéo est réencodée : celui de l'entrée, sauf WebM (VP9 non embarqué) → MP4.
String _container(String ext) => const ['mp4', 'mov', 'mkv'].contains(ext) ? ext : 'mp4';

const _even = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';

/// atempo n'accepte sans perte que 0,5 à 2 : on enchaîne les facteurs.
String tempo(double speed) {
  final f = <double>[];
  var s = speed;
  while (s > 2) {
    f.add(2);
    s /= 2;
  }
  while (s < 0.5) {
    f.add(0.5);
    s /= 0.5;
  }
  return [...f, s].map((x) => 'atempo=$x').join(',');
}

String rotateFilter(String rotate, String flip) => [
      ?const {'90': 'transpose=1', '180': 'hflip,vflip', '270': 'transpose=2'}[rotate],
      ?const {'horizontal': 'hflip', 'vertical': 'vflip'}[flip],
      _even,
    ].join(',');

/// Recadrage au format [ratio] (« 9:16 ») ; [focus] place le cadre, de 0 (début) à 100 (fin).
String cropFilter(String ratio, num focus) {
  final [a, b] = ratio.split(':').map(int.parse).toList();
  final k = focus / 100;
  return "crop='min(iw,ih*$a/$b)':'min(ih,iw*$b/$a)':'(iw-ow)*$k':'(ih-oh)*$k',$_even,setsar=1";
}

/// Plus grand côté d'une vidéo fusionnée : au-delà, l'encodage sur téléphone devient trop long.
const _mergeMax = 1920;

/// Graphe de fusion : tout est ramené au format de la première vidéo, avec un silence là où il n'y a pas de son.
({String graph, int width, int height}) mergeGraph(List<Probe> infos) {
  final k = math.min(1.0, _mergeMax / math.max(infos[0].width, infos[0].height));
  int even(int x) => math.max(2, (x * k / 2).round() * 2);
  final w = even(infos[0].width), h = even(infos[0].height);
  final parts = <String>[];
  for (final (i, x) in infos.indexed) {
    parts.add('[$i:v:0]scale=$w:$h:force_original_aspect_ratio=decrease,pad=$w:$h:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v$i]');
    parts.add(x.audio
        ? '[$i:a:0]aresample=44100:async=1,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a$i]'
        : 'anullsrc=r=44100:cl=stereo,atrim=0:${x.duration},asetpts=PTS-STARTPTS[a$i]');
  }
  final all = [for (var i = 0; i < infos.length; i++) '[v$i][a$i]'].join();
  return (graph: '${parts.join(';')};${all}concat=n=${infos.length}:v=1:a=1[v][a]', width: w, height: h);
}

Future<OutFile> mergeVideos(List<InFile> files, Directory dir, String base, Progress p, bool Function() cancelled) async {
  final infos = [for (final f in files) await probe(f.file.path)];
  if (infos.any((x) => x.width == 0 || x.duration <= 0)) throw ToolError('unprocessable_file');
  final g = mergeGraph(infos);
  return _write(dir, '${base}_merged.mp4', 'video/mp4', [
    for (final f in files) ...['-i', f.file.path],
    '-filter_complex', g.graph, '-map', '[v]', '-map', '[a]', ..._videoCodec('mp4', _kbps(math.min(g.width, g.height))),
  ], infos.fold(0, (a, x) => a + x.duration), p, cancelled);
}

Future<OutFile> mergeAudio(List<InFile> files, String to, Directory dir, String base, Progress p, bool Function() cancelled) async {
  final a = _audio[to] ?? _audio['mp3']!;
  var total = 0.0;
  for (final f in files) {
    total += await durationOf(f.file.path);
  }
  final n = files.length;
  final graph = [
    for (var i = 0; i < n; i++) '[$i:a:0]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a$i]',
    '${[for (var i = 0; i < n; i++) '[a$i]'].join()}concat=n=$n:v=0:a=1[a]',
  ].join(';');
  return _write(dir, '${base}_merged.${a.ext}', a.mime, [
    for (final f in files) ...['-i', f.file.path],
    '-filter_complex', graph, '-map', '[a]', ...a.args(null),
  ], total, p, cancelled);
}

/// Ajoute une piste de sous-titres sans réencoder. [mkv] : pour l'incrustation côté serveur.
Future<OutFile> addSubtitleTrack(InFile video, File srt, Directory dir, String base, Progress p, bool Function() cancelled, {bool mkv = false}) async {
  final to = !mkv && const ['mp4', 'mov', 'webm'].contains(video.ext) ? video.ext : 'mkv';
  final codec = switch (to) { 'mkv' => 'srt', 'webm' => 'webvtt', _ => 'mov_text' };
  return _write(dir, '$base.$to', videoMime[to]!, [
    '-i', video.file.path, '-f', 'srt', '-i', srt.path, '-map', '0:v:0', '-map', '0:a?', '-map', '1:0',
    '-c', 'copy', '-c:s', codec, '-disposition:s:0', 'default',
  ], await durationOf(video.file.path), p, cancelled);
}

Future<List<OutFile>> runMedia(String toolId, List<InFile> files, Map<String, Object?> o, Directory dir, String Function(InFile) baseOf,
    Progress p, bool Function() cancelled) async {
  await FFmpegKitConfig.enableRedirection();
  final out = <OutFile>[];
  for (var i = 0; i < files.length; i++) {
    final f = files[i];
    final base = baseOf(f);
    final input = f.file.path;
    void sub(double r, [String? l]) => p((i + r) / files.length, l);
    Future<OutFile> to(String name, String mime, List<String> args, double total) => _write(dir, name, mime, args, total, sub, cancelled);
    Future<OutFile> filtered(String suffix, String vf, double total, [List<String> audio = const []]) async {
      final t = _container(f.ext);
      return to('${base}_$suffix.$t', videoMime[t]!, ['-i', input, '-vf', vf, ...audio, ..._videoCodec(t, await _kbpsFor(input))], total);
    }

    final dur = await durationOf(input);
    switch (toolId) {
      case 'video.compress':
        if (dur <= 0) throw ToolError('unprocessable_file');
        final totalKbps = ((o['targetMb'] as num?) ?? 25) * 8192 * 0.93 / dur;
        final audio = totalKbps > 600 ? 128 : 64;
        final v = math.max(80, (totalKbps - audio).floor());
        final height = v < 400 ? 360 : v < 900 ? 480 : v < 2000 ? 720 : 1080;
        final c = await to('${base}_compressed.mp4', 'video/mp4', [
          '-i', input, '-vf', "scale=-2:'min($height,ih)'", ..._h264(v), '-c:a', 'aac', '-b:a', '${audio}k', '-movflags', '+faststart',
        ], dur);
        // Une compression ne doit jamais grossir le fichier : on garde l'original s'il est déjà plus léger.
        if (c.file.lengthSync() >= f.file.lengthSync()) await f.file.copy(c.file.path);
        out.add(c);
      case 'video.convert':
        final t = '${o['to'] ?? 'mp4'}';
        out.add(await to('$base.$t', videoMime[t]!, ['-i', input, ..._videoCodec(t, await _kbpsFor(input))], dur));
      case 'video.trim':
        final s = parseTime(o['start']) ?? 0, e = parseTime(o['end']);
        final t = _container(f.ext);
        final len = (e ?? dur) - s;
        out.add(await to('${base}_trim.$t', videoMime[t]!, [
          '-ss', '$s', if (e != null) ...['-t', '${math.max(0.1, e - s)}'], '-i', input, ..._videoCodec(t, await _kbpsFor(input)),
        ], len));
      case 'video.extract-audio':
        final a = _audio['${o['to']}'] ?? _audio['mp3']!;
        out.add(await to('$base.${a.ext}', a.mime, ['-i', input, '-vn', ...a.args(null)], dur));
      case 'video.to-gif':
        final s = parseTime(o['start']) ?? 0;
        final d = (o['duration'] as num?) ?? 5;
        final vf = 'fps=${o['fps'] ?? 12},scale=${o['width'] ?? 480}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4';
        out.add(await to('$base.gif', 'image/gif', ['-ss', '$s', '-t', '$d', '-i', input, '-vf', vf, '-loop', '0'], d.toDouble()));
      case 'video.mute':
        final t = const ['mp4', 'mov', 'mkv', 'webm'].contains(f.ext) ? f.ext : 'mp4';
        out.add(await to('${base}_muted.$t', videoMime[t]!, ['-i', input, '-c', 'copy', '-an'], dur));
      case 'video.rotate':
        out.add(await filtered('rotated', rotateFilter('${o['rotate']}', '${o['flip']}'), dur));
      case 'video.speed':
        final speed = double.tryParse('${o['speed']}') ?? 1;
        final audio = (await probe(input)).audio;
        out.add(await filtered('x${o['speed']}', 'setpts=PTS/$speed${speed > 1 ? ',fps=30' : ''},$_even', dur / speed, [if (audio) ...['-af', tempo(speed)]]));
      case 'video.crop':
        final ratio = '${o['ratio'] ?? '9:16'}';
        out.add(await filtered(ratio.replaceAll(':', 'x'), cropFilter(ratio, (o['focus'] as num?) ?? 50), dur));
      case 'audio.normalize':
        final a = _audio[f.ext] ?? _audio['mp3']!;
        // loudnorm travaille à 192 kHz : on revient à une fréquence courante.
        out.add(await to('${base}_normalized.${a.ext}', a.mime, ['-i', input, '-vn', '-af', 'loudnorm=I=${o['loudness'] ?? -16}:TP=-1.5:LRA=11', '-ar', '48000', ...a.args(null)], dur));
      case 'audio.speed':
        final a = _audio[f.ext] ?? _audio['mp3']!;
        final speed = double.tryParse('${o['speed']}') ?? 1;
        out.add(await to('${base}_x${o['speed']}.${a.ext}', a.mime, ['-i', input, '-vn', '-af', tempo(speed), ...a.args(null)], dur / speed));
      case 'audio.convert':
        final a = _audio['${o['to']}'] ?? _audio['mp3']!;
        out.add(await to('$base.${a.ext}', a.mime, ['-i', input, '-vn', ...a.args(null)], dur));
      case 'audio.compress':
        final br = '${o['bitrate'] ?? 128}';
        out.add(await to('${base}_${br}k.mp3', 'audio/mpeg', ['-i', input, '-vn', ..._audio['mp3']!.args(br)], dur));
      case 'audio.trim':
        final s = parseTime(o['start']) ?? 0;
        final e = parseTime(o['end']) ?? dur;
        final len = math.max(0.1, e - s);
        final fi = (o['fadeIn'] as num?) ?? 0, fo = (o['fadeOut'] as num?) ?? 0;
        final filters = [if (fi > 0) 'afade=t=in:st=0:d=$fi', if (fo > 0) 'afade=t=out:st=${math.max(0, len - fo)}:d=$fo'];
        final a = _audio[f.ext] ?? _audio['mp3']!;
        out.add(await to('${base}_trim.${a.ext}', a.mime, [
          '-ss', '$s', '-t', '$len', '-i', input, '-vn', if (filters.isNotEmpty) ...['-af', filters.join(',')], ...a.args(null),
        ], len));
      default:
        throw ToolError('unsupported');
    }
  }
  return out;
}
