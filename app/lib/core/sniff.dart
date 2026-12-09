import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

/// Type réel d'un fichier, lu dans sa signature (jamais l'extension).
class Sniffed {
  const Sniffed(this.mime, this.ext);
  final String mime;
  final String ext;
}

Future<Sniffed?> sniffFile(File f) async {
  final raf = await f.open();
  try {
    final head = await raf.read(4096);
    return sniffBytes(head, f.path);
  } finally {
    await raf.close();
  }
}

bool _ascii(Uint8List b, int at, String s) {
  if (b.length < at + s.length) return false;
  for (var i = 0; i < s.length; i++) {
    if (b[at + i] != s.codeUnitAt(i)) return false;
  }
  return true;
}

Sniffed? sniffBytes(Uint8List b, [String name = '']) {
  final ext = name.contains('.') ? name.split('.').last.toLowerCase() : '';
  if (b.length < 4) return _byExt(ext);
  if (_ascii(b, 0, '%PDF-')) return const Sniffed('application/pdf', 'pdf');
  if (b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff) return const Sniffed('image/jpeg', 'jpg');
  if (b[0] == 0x89 && _ascii(b, 1, 'PNG')) return const Sniffed('image/png', 'png');
  if (_ascii(b, 0, 'GIF8')) return const Sniffed('image/gif', 'gif');
  if (_ascii(b, 0, 'RIFF') && _ascii(b, 8, 'WEBP')) return const Sniffed('image/webp', 'webp');
  if (_ascii(b, 0, 'RIFF') && _ascii(b, 8, 'WAVE')) return const Sniffed('audio/wav', 'wav');
  if (_ascii(b, 0, 'RIFF') && _ascii(b, 8, 'AVI ')) return const Sniffed('video/x-msvideo', 'avi');
  if (_ascii(b, 0, 'BM')) return const Sniffed('image/bmp', 'bmp');
  if ((b[0] == 0x49 && b[1] == 0x49 && b[2] == 0x2a && b[3] == 0) || (b[0] == 0x4d && b[1] == 0x4d && b[2] == 0 && b[3] == 0x2a)) {
    return const Sniffed('image/tiff', 'tiff');
  }
  if (b[0] == 0 && b[1] == 0 && b[2] == 1 && b[3] == 0) return const Sniffed('image/x-icon', 'ico');
  if (_ascii(b, 4, 'ftyp')) {
    final brand = String.fromCharCodes(b.sublist(8, 12));
    if (const ['heic', 'heix', 'hevc', 'heim', 'heis', 'hevm', 'hevs'].contains(brand)) return const Sniffed('image/heic', 'heic');
    if (const ['mif1', 'msf1'].contains(brand)) return const Sniffed('image/heif', 'heif');
    if (const ['avif', 'avis'].contains(brand)) return const Sniffed('image/avif', 'avif');
    if (brand == 'qt  ') return const Sniffed('video/quicktime', 'mov');
    if (const ['M4A ', 'M4B '].contains(brand)) return const Sniffed('audio/mp4', 'm4a');
    if (brand.startsWith('3g')) return const Sniffed('video/3gpp', '3gp');
    return const Sniffed('video/mp4', 'mp4');
  }
  if (b[0] == 0x1a && b[1] == 0x45 && b[2] == 0xdf && b[3] == 0xa3) {
    final head = latin1.decode(b.sublist(0, b.length < 64 ? b.length : 64));
    return head.contains('webm') ? const Sniffed('video/webm', 'webm') : const Sniffed('video/x-matroska', 'mkv');
  }
  if (_ascii(b, 0, 'ID3') || (b[0] == 0xff && (b[1] & 0xe0) == 0xe0 && (b[1] & 0x06) != 0)) return const Sniffed('audio/mpeg', 'mp3');
  if (b[0] == 0xff && (b[1] & 0xf6) == 0xf0) return const Sniffed('audio/aac', 'aac');
  if (_ascii(b, 0, 'fLaC')) return const Sniffed('audio/flac', 'flac');
  if (_ascii(b, 0, 'OggS')) {
    final head = latin1.decode(b.sublist(0, b.length < 64 ? b.length : 64));
    return head.contains('OpusHead') ? const Sniffed('audio/opus', 'opus') : const Sniffed('audio/ogg', 'ogg');
  }
  if (_ascii(b, 0, 'FORM') && _ascii(b, 8, 'AIFF')) return const Sniffed('audio/aiff', 'aiff');
  if (_ascii(b, 0, '#!AMR')) return const Sniffed('audio/amr', 'amr');
  if (_ascii(b, 0, 'Rar!')) return const Sniffed('application/vnd.rar', 'rar');
  if (b[0] == 0x37 && b[1] == 0x7a && b[2] == 0xbc && b[3] == 0xaf) return const Sniffed('application/x-7z-compressed', '7z');
  if (b[0] == 0x1f && b[1] == 0x8b) return const Sniffed('application/gzip', 'gz');
  if (b.length > 262 && _ascii(b, 257, 'ustar')) return const Sniffed('application/x-tar', 'tar');
  if (_ascii(b, 0, 'PK\x03\x04') || _ascii(b, 0, 'PK\x05\x06')) {
    final head = latin1.decode(b.sublist(0, b.length < 2048 ? b.length : 2048));
    if (head.contains('word/')) return const Sniffed('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx');
    if (head.contains('xl/')) return const Sniffed('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
    if (head.contains('ppt/')) return const Sniffed('application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx');
    if (head.contains('opendocument.text')) return const Sniffed('application/vnd.oasis.opendocument.text', 'odt');
    if (head.contains('opendocument.spreadsheet')) return const Sniffed('application/vnd.oasis.opendocument.spreadsheet', 'ods');
    if (head.contains('opendocument.presentation')) return const Sniffed('application/vnd.oasis.opendocument.presentation', 'odp');
    if (const ['docx', 'xlsx', 'pptx'].contains(ext)) return _byExt(ext);
    return const Sniffed('application/zip', 'zip');
  }
  if (b[0] == 0xd0 && b[1] == 0xcf && b[2] == 0x11 && b[3] == 0xe0) {
    if (ext == 'xls') return const Sniffed('application/vnd.ms-excel', 'xls');
    if (ext == 'ppt') return const Sniffed('application/vnd.ms-powerpoint', 'ppt');
    return const Sniffed('application/msword', 'doc');
  }
  if (_ascii(b, 0, '{\\rtf')) return const Sniffed('application/rtf', 'rtf');
  final text = utf8.decode(b.sublist(0, b.length < 512 ? b.length : 512), allowMalformed: true).trimLeft();
  if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.contains('<svg'))) return const Sniffed('image/svg+xml', 'svg');
  return _byExt(ext) ?? (_looksLikeText(b) ? const Sniffed('text/plain', 'txt') : null);
}

/// Texte brut : UTF-8 valide (fin de tampon tolérée) sans octet de contrôle binaire.
bool _looksLikeText(Uint8List b) {
  final n = b.length < 4096 ? b.length : 4096;
  for (var i = 0; i < n; i++) {
    final c = b[i];
    if (c == 0x09 || c == 0x0a || c == 0x0d || c == 0x0c) continue;
    if (c < 0x20 || c == 0x7f) return false;
  }
  var end = n;
  for (var i = n - 1; i >= 0 && i >= n - 4; i--) {
    if ((b[i] & 0xc0) == 0xc0) {
      end = i;
      break;
    }
    if ((b[i] & 0x80) == 0) break;
  }
  try {
    utf8.decode(b.sublist(0, end));
    return true;
  } on FormatException {
    return false;
  }
}

Sniffed? _byExt(String ext) {
  const m = {
    'csv': 'text/csv', 'txt': 'text/plain', 'json': 'application/json', 'xml': 'application/xml', 'md': 'text/markdown',
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  return m[ext] == null ? null : Sniffed(m[ext]!, ext);
}

String baseName(String path) {
  final name = path.split(Platform.pathSeparator).last;
  final i = name.lastIndexOf('.');
  return i > 0 ? name.substring(0, i) : name;
}

String fileName(String path) => path.split(Platform.pathSeparator).last;

String formatBytes(int n, String locale) {
  const units = ['B', 'KB', 'MB', 'GB'];
  var v = n.toDouble();
  var i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  final digits = v < 10 && i > 0 ? 1 : 0;
  var s = v.toStringAsFixed(digits);
  if (const ['fr', 'de', 'es', 'pt', 'ru', 'id', 'tr', 'vi'].contains(locale)) s = s.replaceAll('.', ',');
  return '$s ${units[i]}';
}
