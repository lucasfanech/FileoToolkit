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

/// Débit vidéo raisonnable selon la hauteur de la source.
Future<int> _kbpsFor(String path) async {
  final s = await FFprobeKit.getMediaInformation(path);
  final streams = s.getMediaInformation()?.getStreams() ?? [];
  final v = streams.where((x) => x.getType() == 'video').firstOrNull;
  final h = v?.getHeight() ?? 720;
  return h >= 2000 ? 12000 : h >= 1000 ? 5000 : h >= 700 ? 2800 : 1200;
}

/// Sortie exploitable : non vide et contenant au moins une piste
/// (MediaCodec peut produire un MP4 réduit à ses en-têtes).
Future<bool> _valid(File f, double expected) async {
  if (!f.existsSync() || f.lengthSync() == 0) return false;
  final info = (await FFprobeKit.getMediaInformation(f.path)).getMediaInformation();
  return info != null && info.getStreams().isNotEmpty;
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
    Future<OutFile> to(String name, String mime, List<String> args, double total) async {
      final file = File('${dir.path}/$name');
      try {
        await _run([...args, file.path], total, sub, cancelled);
      } on ToolError catch (e) {
        if (e.code == 'cancelled' || !args.contains('h264_mediacodec')) rethrow;
      }
      // Encodeur matériel indisponible ou refusé (résolution, profil), ou sortie vide
      // (MP4 sans piste) : on refait en MPEG-4 logiciel.
      final hw = args.indexOf('h264_mediacodec');
      if (hw >= 0 && !await _valid(file, total)) {
        final soft = [...args]..[hw] = 'mpeg4';
        await _run([...soft, file.path], total, sub, cancelled);
      }
      if (!await _valid(file, total)) throw ToolError('unprocessable_file');
      return OutFile(file, name, mime);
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
        final t = const ['mp4', 'mov', 'mkv', 'webm'].contains(f.ext) ? f.ext : 'mp4';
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
