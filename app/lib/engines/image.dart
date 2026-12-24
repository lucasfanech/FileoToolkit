import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Rect, Size;

import 'package:flutter_image_compress/flutter_image_compress.dart';
import 'package:image/image.dart' as img;

import 'text_image.dart';
import 'types.dart';

/// Images sur l'appareil : paquet `image` (Dart pur, dans un isolat) et
/// décodeur/encodeur Android (HEIC, AVIF, WebP) via flutter_image_compress.

const _nativeDecode = {'heic', 'heif', 'avif'};

/// Décode une image (orientation EXIF appliquée). Les métadonnées EXIF sont gardées dans `image.exif`.
Future<img.Image> decode(InFile f) async {
  if (f.ext == 'svg') throw ToolError('unsupported');
  Uint8List bytes;
  if (_nativeDecode.contains(f.ext)) {
    final png = await FlutterImageCompress.compressWithFile(f.file.path,
        format: CompressFormat.png, quality: 100, minWidth: 100000, minHeight: 100000, keepExif: false);
    if (png == null) throw ToolError('unprocessable_file');
    bytes = png;
  } else {
    bytes = await f.file.readAsBytes();
  }
  final im = await Isolate.run(() {
    final d = img.decodeImage(bytes);
    return d == null ? null : img.bakeOrientation(d);
  });
  if (im == null) throw ToolError('unprocessable_file');
  return im;
}

/// Encode vers [to] (jpg, png, webp, gif, bmp, tiff, ico).
Future<Uint8List> encode(img.Image im, String to, {int quality = 90, bool keepExif = false}) async {
  if (to == 'webp') {
    final png = await Isolate.run(() => img.encodePng(im, level: 1));
    return FlutterImageCompress.compressWithList(png, format: CompressFormat.webp, quality: quality, minWidth: 100000, minHeight: 100000);
  }
  if (to == 'avif') throw ToolError('unsupported');
  return Isolate.run(() {
    if (!keepExif) im.exif = img.ExifData();
    return switch (to) {
      'png' => img.encodePng(im, level: 6),
      'gif' => img.encodeGif(im),
      'bmp' => img.encodeBmp(im),
      'tiff' => img.encodeTiff(im),
      'ico' => img.encodeIco(im.width > 256 || im.height > 256 ? img.copyResize(im, width: im.width >= im.height ? 256 : null, height: im.height > im.width ? 256 : null, interpolation: img.Interpolation.average) : im),
      _ => img.encodeJpg(_flatten(im), quality: quality),
    };
  });
}

/// JPEG n'a pas de transparence : fond blanc.
img.Image _flatten(img.Image im) {
  if (!im.hasAlpha) return im;
  final bg = img.Image(width: im.width, height: im.height, numChannels: 3)..clear(img.ColorRgb8(255, 255, 255));
  return img.compositeImage(bg, im)..exif = im.exif;
}

String extFor(String to) => to == 'jpeg' ? 'jpg' : to;

/// Sortie « même format » quand l'entrée n'est pas réencodable telle quelle.
String sameFormat(String ext) => switch (ext) {
      'jpg' || 'jpeg' => 'jpg',
      'png' || 'webp' || 'gif' || 'bmp' || 'tiff' || 'ico' => ext,
      _ => 'jpg',
    };

Future<OutFile> _write(Directory dir, String name, Uint8List bytes) async {
  final f = File('${dir.path}/$name');
  await f.writeAsBytes(bytes);
  return OutFile(f, name, mimeOf(name));
}

Future<OutFile> convert(InFile f, Directory dir, String base, Map<String, Object?> o) async {
  final to = extFor('${o['to'] ?? 'jpg'}');
  final im = await decode(f);
  final bytes = await encode(im, to, quality: (o['quality'] as num?)?.toInt() ?? 90, keepExif: o['stripExif'] == false);
  return _write(dir, '$base.$to', bytes);
}

Future<OutFile> compress(InFile f, Directory dir, String base, Map<String, Object?> o) async {
  final im = await decode(f);
  final to = switch (f.ext) { 'png' => 'png', 'webp' => 'webp', _ => 'jpg' };
  Uint8List out;
  if (o['mode'] == 'target') {
    final target = ((o['targetKb'] as num?)?.toInt() ?? 200) * 1024;
    out = await _toTarget(im, to == 'png' ? 'jpg' : to, target);
    return _write(dir, '${base}_compressed.${to == 'png' ? 'jpg' : to}', out);
  }
  final q = (o['quality'] as num?)?.toInt() ?? 75;
  if (to == 'png') {
    // PNG : palette de 256 couleurs, sans perte de dimensions.
    out = await Isolate.run(() => img.encodePng(img.quantize(im, numberOfColors: math.max(16, (256 * q / 100).round())), level: 9));
  } else {
    out = await encode(im, to, quality: q);
  }
  final orig = await f.file.length();
  if (out.length >= orig && f.ext == to) out = await f.file.readAsBytes();
  return _write(dir, '${base}_compressed.$to', out);
}

/// Cherche la meilleure qualité sous [target] octets, puis réduit les dimensions si besoin.
Future<Uint8List> _toTarget(img.Image im, String to, int target) async {
  var cur = im;
  for (var round = 0; round < 6; round++) {
    var lo = 10, hi = 95;
    Uint8List? best;
    while (lo <= hi) {
      final mid = (lo + hi) ~/ 2;
      final b = await encode(cur, to, quality: mid);
      if (b.length <= target) {
        best = b;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best != null) return best;
    final c = cur;
    cur = await Isolate.run(() => img.copyResize(c, width: (c.width * 0.75).round(), interpolation: img.Interpolation.average));
  }
  return encode(cur, to, quality: 10);
}

const _presets = {
  'square': (1080, 1080), 'story': (1080, 1920), 'landscape': (1200, 675), 'facebook-cover': (820, 312),
  'youtube': (1280, 720), 'linkedin': (1584, 396),
};

Future<OutFile> resize(InFile f, Directory dir, String base, Map<String, Object?> o) async {
  final im = await decode(f);
  final mode = '${o['mode'] ?? 'pixels'}';
  final res = await Isolate.run(() {
    if (mode == 'percent') {
      final p = ((o['percent'] as num?) ?? 50) / 100;
      return img.copyResize(im, width: math.max(1, (im.width * p).round()), interpolation: img.Interpolation.cubic);
    }
    if (mode == 'preset') {
      final s = _presets['${o['preset']}'] ?? _presets['square']!;
      return _cover(im, s.$1, s.$2);
    }
    final w = (o['width'] as num?)?.toInt() ?? 0;
    final h = (o['height'] as num?)?.toInt() ?? 0;
    if (w > 0 && h > 0) return img.copyResize(im, width: w, height: h, interpolation: img.Interpolation.cubic);
    return img.copyResize(im, width: w > 0 ? w : null, height: h > 0 ? h : null, interpolation: img.Interpolation.cubic);
  });
  final to = sameFormat(f.ext);
  final suffix = '${res.width}x${res.height}';
  return _write(dir, '${base}_$suffix.$to', await encode(res, to, quality: 90, keepExif: true));
}

/// Recadre au centre pour remplir exactement w×h.
img.Image _cover(img.Image im, int w, int h) {
  final scale = math.max(w / im.width, h / im.height);
  final r = img.copyResize(im, width: (im.width * scale).ceil(), height: (im.height * scale).ceil(), interpolation: img.Interpolation.cubic);
  return img.copyCrop(r, x: (r.width - w) ~/ 2, y: (r.height - h) ~/ 2, width: w, height: h);
}

Future<OutFile> cropRotate(InFile f, Directory dir, String base, Map<String, Object?> o, {Map<String, double>? crop}) async {
  final im = await decode(f);
  final res = await Isolate.run(() {
    var r = im;
    if (crop != null) {
      r = img.copyCrop(r,
          x: (crop['x']! * r.width).round(), y: (crop['y']! * r.height).round(),
          width: math.max(1, (crop['w']! * r.width).round()), height: math.max(1, (crop['h']! * r.height).round()));
    } else if (o['ratio'] != null && o['ratio'] != 'free') {
      final parts = '${o['ratio']}'.split(':').map(int.parse).toList();
      final want = parts[0] / parts[1];
      final have = r.width / r.height;
      final cw = have > want ? (r.height * want).round() : r.width;
      final ch = have > want ? r.height : (r.width / want).round();
      r = img.copyCrop(r, x: (r.width - cw) ~/ 2, y: (r.height - ch) ~/ 2, width: cw, height: ch);
    }
    final deg = int.tryParse('${o['rotate'] ?? 0}') ?? 0;
    if (deg != 0) r = img.copyRotate(r, angle: deg);
    if (o['flip'] == 'horizontal') r = img.flipHorizontal(r);
    if (o['flip'] == 'vertical') r = img.flipVertical(r);
    return r;
  });
  final to = sameFormat(f.ext);
  return _write(dir, '${base}_edited.$to', await encode(res, to, quality: 92, keepExif: true));
}

/// Retire EXIF/GPS. JPEG et PNG : sans réencodage quand l'orientation est neutre.
Future<OutFile> stripExif(InFile f, Directory dir, String base) async {
  final bytes = await f.file.readAsBytes();
  if (f.ext == 'jpg' || f.ext == 'jpeg') {
    final r = _stripJpeg(bytes);
    if (r != null) return _write(dir, '${base}_clean.jpg', r);
  } else if (f.ext == 'png') {
    return _write(dir, '${base}_clean.png', _stripPng(bytes));
  }
  final im = await decode(f);
  final to = sameFormat(f.ext);
  return _write(dir, '${base}_clean.$to', await encode(im, to, quality: 92));
}

/// Retire APP1 (EXIF, XMP), APP13 (IPTC) et commentaires. Null si l'image est tournée par EXIF.
Uint8List? _stripJpeg(Uint8List b) {
  if (b.length < 4 || b[0] != 0xff || b[1] != 0xd8) return null;
  final orientation = _jpegOrientation(b);
  if (orientation != null && orientation != 1) return null;
  final out = BytesBuilder()..add([0xff, 0xd8]);
  var i = 2;
  while (i + 4 <= b.length) {
    if (b[i] != 0xff) return null;
    final marker = b[i + 1];
    if (marker == 0xda) {
      out.add(b.sublist(i));
      return out.toBytes();
    }
    final len = (b[i + 2] << 8) | b[i + 3];
    final drop = marker == 0xe1 || marker == 0xed || marker == 0xfe;
    if (!drop) out.add(b.sublist(i, i + 2 + len));
    i += 2 + len;
  }
  return null;
}

int? _jpegOrientation(Uint8List b) {
  try {
    final exif = img.decodeJpgExif(b);
    return exif?.imageIfd.orientation;
  } on Object {
    return null;
  }
}

Uint8List _stripPng(Uint8List b) {
  const drop = {'eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'};
  final out = BytesBuilder()..add(b.sublist(0, 8));
  var i = 8;
  while (i + 12 <= b.length) {
    final len = (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
    final type = String.fromCharCodes(b.sublist(i + 4, i + 8));
    final end = i + 12 + len;
    if (end > b.length) break;
    if (!drop.contains(type)) out.add(b.sublist(i, end));
    i = end;
  }
  return out.toBytes();
}

const _formPresets = {'photo-35x45': (413, 531), 'photo-200x230': (200, 230), 'signature-140x60': (140, 60)};

Future<OutFile> formPhoto(InFile f, Directory dir, String base, Map<String, Object?> o) async {
  final im = await decode(f);
  final p = _formPresets['${o['preset']}'];
  final w = p?.$1 ?? (o['width'] as num?)?.toInt() ?? 413;
  final h = p?.$2 ?? (o['height'] as num?)?.toInt() ?? 531;
  final res = await Isolate.run(() => _cover(im, w, h));
  final maxKb = (o['maxKb'] as num?)?.toInt() ?? 100;
  return _write(dir, '${base}_${w}x$h.jpg', await _toTarget(res, 'jpg', maxKb * 1024));
}

/// Convertit en JPEG pour un PDF (avec dimensions).
Future<({Uint8List jpg, int w, int h})> asJpeg(InFile f) async {
  if (f.ext == 'jpg' || f.ext == 'jpeg') {
    final b = await f.file.readAsBytes();
    final o = _jpegOrientation(b);
    if (o == null || o == 1) {
      final size = await Isolate.run(() {
        final info = img.JpegDecoder().startDecode(b);
        return info == null ? null : (info.width, info.height);
      });
      if (size != null) return (jpg: b, w: size.$1, h: size.$2);
    }
  }
  final im = await decode(f);
  return (jpg: await encode(im, 'jpg', quality: 90), w: im.width, h: im.height);
}

/* ---------- Masquer une zone ---------- */

/// Floute, pixelise ou noircit des zones, données en fraction de l'image. Le détail d'origine est réellement perdu :
/// la zone est réduite à quelques points avant d'être agrandie. L'image est réencodée sans ses métadonnées.
Future<OutFile> redact(InFile f, Directory dir, String base, List<Rect> zones, Map<String, Object?> o) async {
  final src = await decode(f);
  final effect = '${o['effect'] ?? 'pixelate'}';
  final strength = (o['strength'] as num?)?.toDouble() ?? 60;
  final res = await Isolate.run(() => redactImage(src, zones, effect, strength));
  final to = sameFormat(f.ext);
  return _write(dir, '${base}_hidden.$to', await encode(res, to, quality: 92));
}

img.Image redactImage(img.Image src, List<Rect> zones, String effect, double strength) {
  final im = img.Image.from(src, noAnimation: true).convert(format: img.Format.uint8, numChannels: src.hasAlpha ? 4 : 3);
  im.textData = null;
  for (final z in zones) {
    final x = math.max(0, (z.left * im.width).floor()), y = math.max(0, (z.top * im.height).floor());
    final w = math.min(im.width - x, (z.width * im.width).ceil()), h = math.min(im.height - y, (z.height * im.height).ceil());
    if (w < 1 || h < 1) continue;
    if (effect == 'black') {
      img.fillRect(im, x1: x, y1: y, x2: x + w - 1, y2: y + h - 1, color: img.ColorRgba8(0, 0, 0, 255), alphaBlend: false);
      continue;
    }
    // Au plus 24 blocs sur le petit côté, au moins 3 : illisible même au réglage le plus léger.
    final blocks = (24 - 21 * (strength - 10) / 90).round();
    final cell = math.max(2.0, math.min(w, h) / blocks);
    final small = img.copyResize(img.copyCrop(im, x: x, y: y, width: w, height: h),
        width: math.max(1, (w / cell).round()), height: math.max(1, (h / cell).round()), interpolation: img.Interpolation.average);
    final big = img.copyResize(small, width: w, height: h, interpolation: effect == 'blur' ? img.Interpolation.cubic : img.Interpolation.nearest);
    img.compositeImage(im, big, dstX: x, dstY: y, blend: img.BlendMode.direct);
  }
  return im;
}

/* ---------- Assembler des images ---------- */

/// Un téléphone garde moins d'images en mémoire qu'un ordinateur : 30 Mpx, soit une affiche A3 à 200 dpi et plus.
const _maxSide = 16000, _maxArea = 30000000;

/// Place de chaque image, dans la même unité que [sizes].
({List<Rect> cells, double width, double height}) combineLayout(List<Size> sizes, String layout, int columns, double gap) {
  double median(Iterable<double> v) => (v.toList()..sort())[(v.length - 1) ~/ 2];
  final cells = <Rect>[];
  var w = 0.0, h = 0.0;
  if (layout == 'vertical') {
    w = sizes.map((s) => s.width).reduce(math.max);
    for (final s in sizes) {
      final ch = w * s.height / s.width;
      cells.add(Rect.fromLTWH(0, h, w, ch));
      h += ch + gap;
    }
    h -= gap;
  } else if (layout == 'grid') {
    final cols = math.min(math.max(1, columns), sizes.length), rows = (sizes.length / cols).ceil();
    final cw = median(sizes.map((s) => s.width)), ch = cw / median(sizes.map((s) => s.width / s.height));
    for (final (i, s) in sizes.indexed) {
      final k = math.min(cw / s.width, ch / s.height), iw = s.width * k, ih = s.height * k;
      cells.add(Rect.fromLTWH((i % cols) * (cw + gap) + (cw - iw) / 2, (i ~/ cols) * (ch + gap) + (ch - ih) / 2, iw, ih));
    }
    w = cols * (cw + gap) - gap;
    h = rows * (ch + gap) - gap;
  } else {
    h = sizes.map((s) => s.height).reduce(math.max);
    for (final s in sizes) {
      final cw = h * s.width / s.height;
      cells.add(Rect.fromLTWH(w, 0, cw, h));
      w += cw + gap;
    }
    w -= gap;
  }
  return (cells: cells, width: w, height: h);
}

/// [labels] : « Avant » et « Après », pour la disposition avant/après.
Future<OutFile> combine(List<InFile> files, Directory dir, String base, Map<String, Object?> o, List<String> labels, Progress p, bool Function() cancelled) async {
  final parts = <({Uint8List bytes, int w, int h})>[];
  for (final (i, f) in files.indexed) {
    if (cancelled()) throw ToolError('cancelled');
    parts.add(await _forCanvas(f));
    p((i + 1) / files.length * 0.6);
  }
  final layout = '${o['layout'] ?? 'vertical'}';
  final l = combineLayout([for (final x in parts) Size(x.w.toDouble(), x.h.toDouble())], layout, (o['columns'] as num?)?.toInt() ?? 2, (o['gap'] as num?)?.toDouble() ?? 0);
  final k = [1.0, _maxSide / l.width, _maxSide / l.height, math.sqrt(_maxArea / (l.width * l.height))].reduce(math.min);
  final width = math.max(1, (l.width * k).round()), height = math.max(1, (l.height * k).round());
  final black = o['background'] == 'black';
  final size = math.max(14.0, height * 0.045);
  final badges = layout == 'before-after' ? [for (final x in labels.take(parts.length)) await badgePng(x, size)] : const <Uint8List>[];
  final png = o['to'] == 'png';
  final cells = l.cells;
  final bytes = await Isolate.run(() {
    final c = img.Image(width: width, height: height)..clear(black ? img.ColorRgb8(0, 0, 0) : img.ColorRgb8(255, 255, 255));
    for (final (i, x) in parts.indexed) {
      final im = img.decodeImage(x.bytes);
      if (im == null) return null;
      final z = cells[i];
      final w = math.max(1, (z.width * k).round()), h = math.max(1, (z.height * k).round());
      final s = img.copyResize(im.convert(numChannels: im.hasAlpha ? 4 : 3), width: w, height: h, interpolation: w < im.width ? img.Interpolation.average : img.Interpolation.cubic);
      img.compositeImage(c, s, dstX: (z.left * k).round(), dstY: (z.top * k).round());
    }
    for (final (i, b) in badges.indexed) {
      img.compositeImage(c, img.decodePng(b)!, dstX: (cells[i].left * k + size * 0.6).round(), dstY: (size * 0.6).round());
    }
    return png ? img.encodePng(c, level: 6) : img.encodeJpg(c, quality: 92);
  });
  if (bytes == null) throw ToolError('unprocessable_file');
  p(1);
  return _write(dir, '${base}_combined.${png ? 'png' : 'jpg'}', bytes);
}

/// JPEG, ou PNG quand l'image est transparente : le fond choisi se voit alors au travers.
Future<({Uint8List bytes, int w, int h})> _forCanvas(InFile f) async {
  if (const {'jpg', 'jpeg', 'heic', 'heif', 'bmp', 'tiff'}.contains(f.ext)) {
    final j = await asJpeg(f);
    return (bytes: j.jpg, w: j.w, h: j.h);
  }
  final im = await decode(f);
  final alpha = im.hasAlpha;
  return (bytes: await encode(im, alpha ? 'png' : 'jpg', quality: 95), w: im.width, h: im.height);
}

/// Logo ou image à poser sur un PDF : PNG d'au plus 1600 px, avec ses proportions.
Future<({Uint8List png, double aspect})> logoPng(InFile f) async {
  final im = await decode(f);
  final png = await Isolate.run(() {
    final k = 1600 / math.max(im.width, im.height);
    return img.encodePng(k < 1 ? img.copyResize(im, width: (im.width * k).round(), interpolation: img.Interpolation.average) : im);
  });
  return (png: png, aspect: im.width / im.height);
}

/// Aperçu JPEG d'au plus 1400 px, orientation appliquée.
Future<({Uint8List jpg, double aspect})> preview(InFile f) async {
  final im = await decode(f);
  final jpg = await Isolate.run(() {
    final k = 1400 / math.max(im.width, im.height);
    return img.encodeJpg(_flatten(k < 1 ? img.copyResize(im, width: (im.width * k).round(), interpolation: img.Interpolation.average) : im), quality: 85);
  });
  return (jpg: jpg, aspect: im.width / im.height);
}
