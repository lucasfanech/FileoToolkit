import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Rect, Size;

import 'package:image/image.dart' as img;
import 'package:pdfrx/pdfrx.dart' as rx;
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;

import 'types.dart';

/// Opérations PDF sur l'appareil.
/// Pages (fusion, découpe, ordre, rotation) : PDFium via pdfrx, sans perte.
/// Dessin (filigrane, numéros, signature) et chiffrement AES-256 : Syncfusion.

var _seq = 0;
String _src(String tag) => 'fileo-$tag-${_seq++}';

Future<rx.PdfDocument> openPdf(File f, {String? password}) async {
  try {
    return await rx.PdfDocument.openFile(
      f.path,
      passwordProvider: password == null ? null : () => password,
      firstAttemptByEmptyPassword: password == null,
    );
  } on rx.PdfPasswordException {
    throw ToolError(password == null ? 'encrypted' : 'wrongPassword');
  } on Object {
    throw ToolError('unprocessable_file');
  }
}

Future<int> pageCount(File f) async {
  final d = await openPdf(f);
  try {
    return d.pages.length;
  } finally {
    await d.dispose();
  }
}

Future<File> _assemble(List<rx.PdfPage> pages, File out) async {
  final doc = await rx.PdfDocument.createNew(sourceName: _src('new'));
  try {
    doc.pages = pages;
    await out.writeAsBytes(await doc.encodePdf());
    return out;
  } finally {
    await doc.dispose();
  }
}

Future<File> merge(List<File> files, File out, Progress p) async {
  final docs = <rx.PdfDocument>[];
  try {
    final pages = <rx.PdfPage>[];
    for (var i = 0; i < files.length; i++) {
      final d = await openPdf(files[i]);
      docs.add(d);
      pages.addAll(d.pages);
      p((i + 1) / files.length * 0.8);
    }
    return await _assemble(pages, out);
  } finally {
    for (final d in docs) {
      await d.dispose();
    }
  }
}

/// « 1-3, 5, 8- » → groupes d'indices (base 0), une plage par fichier.
List<List<int>> parseRanges(String spec, int n) {
  final groups = <List<int>>[];
  for (final raw in spec.split(RegExp('[,;]')).map((s) => s.trim()).where((s) => s.isNotEmpty)) {
    final m = RegExp(r'^(\d*)\s*[-–]\s*(\d*)$').firstMatch(raw);
    int a, b;
    if (m != null) {
      a = m[1]!.isEmpty ? 1 : int.parse(m[1]!);
      b = m[2]!.isEmpty ? n : int.parse(m[2]!);
    } else if (RegExp(r'^\d+$').hasMatch(raw)) {
      a = b = int.parse(raw);
    } else {
      throw ToolError('invalidRanges');
    }
    if (a < 1 || b > n || a > b) throw ToolError('invalidRanges');
    groups.add([for (var i = a - 1; i < b; i++) i]);
  }
  if (groups.isEmpty) throw ToolError('invalidRanges');
  return groups;
}

List<int> parsePageSet(String spec, int n) => (parseRanges(spec, n).expand((g) => g).toSet().toList())..sort();

Future<List<File>> split(File f, Directory dir, String base, Map<String, Object?> o, Progress p) async {
  final src = await openPdf(f);
  try {
    final n = src.pages.length;
    List<List<int>> groups;
    final mode = '${o['mode']}';
    if (mode == 'every') {
      final k = math.max(1, (o['every'] as num?)?.toInt() ?? 1);
      groups = [for (var i = 0; i < n; i += k) [for (var j = i; j < math.min(n, i + k); j++) j]];
    } else if (mode == 'size') {
      final limit = ((o['sizeMb'] as num?)?.toInt() ?? 10) * 1024 * 1024;
      final sizes = <int>[];
      final tmp = File('${dir.path}/.size.pdf');
      for (var i = 0; i < n; i++) {
        sizes.add((await _assemble([src.pages[i]], tmp)).lengthSync());
        p((i + 1) / n / 2);
      }
      await tmp.delete();
      groups = [];
      var cur = <int>[];
      var acc = 0;
      for (var i = 0; i < n; i++) {
        if (cur.isNotEmpty && acc + sizes[i] > limit) {
          groups.add(cur);
          cur = [];
          acc = 0;
        }
        cur.add(i);
        acc += sizes[i];
      }
      if (cur.isNotEmpty) groups.add(cur);
    } else {
      groups = parseRanges('${o['ranges'] ?? ''}', n);
    }
    final out = <File>[];
    for (var g = 0; g < groups.length; g++) {
      final idx = groups[g];
      final label = idx.length == 1 ? '${idx.first + 1}' : '${idx.first + 1}-${idx.last + 1}';
      out.add(await _assemble([for (final i in idx) src.pages[i]], File('${dir.path}/${base}_$label.pdf')));
      p(0.5 + (g + 1) / groups.length / 2);
    }
    return out;
  } finally {
    await src.dispose();
  }
}

Future<File> keepPages(File f, List<int> pages, bool delete, File out) async {
  final src = await openPdf(f);
  try {
    final n = src.pages.length;
    final set = pages.toSet();
    final keep = delete ? [for (var i = 0; i < n; i++) if (!set.contains(i)) i] : pages.where((i) => i < n).toList();
    if (keep.isEmpty) throw ToolError('invalidRanges');
    return await _assemble([for (final i in keep) src.pages[i]], out);
  } finally {
    await src.dispose();
  }
}

/// Nouvel ordre ; [rotate] = rotation supplémentaire en degrés (multiple de 90).
Future<File> organize(File f, List<({int index, int rotate})> order, File out) async {
  final src = await openPdf(f);
  try {
    final pages = <rx.PdfPage>[];
    for (final o in order) {
      var pg = src.pages[o.index];
      final quarter = ((o.rotate ~/ 90) % 4 + 4) % 4;
      if (quarter > 0) pg = pg.rotatedBy(rx.PdfPageRotation.values[quarter]);
      pages.add(pg);
    }
    return await _assemble(pages, out);
  } finally {
    await src.dispose();
  }
}

Future<File> unlock(File f, String password, File out) async {
  final src = await openPdf(f, password: password);
  try {
    await out.writeAsBytes(await src.encodePdf(removeSecurity: true));
    return out;
  } finally {
    await src.dispose();
  }
}

// ---------- Rendu en images ----------

/// Rend une page en pixels (fond blanc). [scale] = pixels par point PDF.
Future<img.Image> renderPage(rx.PdfPage page, double scale) async {
  final w = math.max(1, (page.width * scale).round());
  final h = math.max(1, (page.height * scale).round());
  final r = await page.render(fullWidth: w.toDouble(), fullHeight: h.toDouble(), backgroundColor: 0xffffffff);
  if (r == null) throw ToolError('unprocessable_file');
  try {
    return img.Image.fromBytes(width: r.width, height: r.height, bytes: r.pixels.buffer, order: img.ChannelOrder.bgra, numChannels: 4);
  } finally {
    r.dispose();
  }
}

Future<List<File>> toImages(File f, Directory dir, String base, Map<String, Object?> o, Progress p) async {
  final src = await openPdf(f);
  try {
    final png = o['format'] == 'png';
    final scale = (int.tryParse('${o['dpi']}') ?? 150) / 72;
    final out = <File>[];
    final n = src.pages.length;
    for (var i = 0; i < n; i++) {
      final im = await renderPage(src.pages[i], scale);
      final bytes = await Isolate.run(() => png ? img.encodePng(im.convert(numChannels: 3)) : img.encodeJpg(im, quality: 88));
      final file = File('${dir.path}/${base}_${(i + 1).toString().padLeft(n.toString().length, '0')}.${png ? 'png' : 'jpg'}');
      await file.writeAsBytes(bytes);
      out.add(file);
      p((i + 1) / n);
    }
    return out;
  } finally {
    await src.dispose();
  }
}

// ---------- Compression ----------

const _levels = {
  'low': (dpi: 150.0, q: 85),
  'recommended': (dpi: 110.0, q: 70),
  'extreme': (dpi: 80.0, q: 50),
};

/// Les pages avec du texte gardent leur contenu vectoriel (texte sélectionnable) ;
/// les pages sans texte (scans, photos) sont ré-encodées en JPEG à la résolution du niveau.
Future<File> compress(File f, String level, File out, Progress p) async {
  final lv = _levels[level] ?? _levels['recommended']!;
  final src = await openPdf(f);
  final extra = <rx.PdfDocument>[];
  try {
    final pages = <rx.PdfPage>[];
    final n = src.pages.length;
    for (var i = 0; i < n; i++) {
      final page = src.pages[i];
      final text = (await page.loadText())?.fullText.trim() ?? '';
      final images = await page.loadImages();
      if (text.length < 20 && images.isNotEmpty) {
        final im = await renderPage(page, lv.dpi / 72);
        final jpg = await Isolate.run(() => img.encodeJpg(im, quality: lv.q));
        final d = await rx.PdfDocument.createFromJpegData(jpg, width: page.width, height: page.height, sourceName: _src('jpg'));
        extra.add(d);
        pages.add(d.pages.first);
      } else {
        pages.add(page);
      }
      p((i + 1) / n * 0.9);
    }
    await _assemble(pages, out);
    // Jamais plus gros que l'original.
    if (await out.length() >= await f.length()) await f.copy(out.path);
    return out;
  } finally {
    for (final d in extra) {
      await d.dispose();
    }
    await src.dispose();
  }
}

// ---------- Images → PDF ----------

const _sizes = {'a4': (595.28, 841.89), 'letter': (612.0, 792.0)};
const _margins = {'none': 0.0, 'small': 20.0, 'large': 50.0};

/// [jpegs] : images déjà converties en JPEG (avec leurs dimensions en pixels).
Future<File> fromImages(List<({Uint8List jpg, int w, int h})> jpegs, Map<String, Object?> o, File out, Progress p) async {
  final doc = sf.PdfDocument();
  try {
    doc.pageSettings.margins.all = 0;
    for (var i = 0; i < jpegs.length; i++) {
      final im = jpegs[i];
      final m = _margins['${o['margin']}'] ?? 20;
      double w, h;
      if (o['pageSize'] == 'fit') {
        w = im.w * 0.75 + 2 * m;
        h = im.h * 0.75 + 2 * m;
      } else {
        final s = _sizes['${o['pageSize']}'] ?? _sizes['a4']!;
        final landscape = o['orientation'] == 'landscape' || (o['orientation'] != 'portrait' && im.w > im.h);
        (w, h) = landscape ? (s.$2, s.$1) : (s.$1, s.$2);
      }
      final section = doc.sections!.add();
      section.pageSettings.size = Size(w, h);
      section.pageSettings.margins.all = 0;
      final page = section.pages.add();
      final scale = math.min((w - 2 * m) / im.w, (h - 2 * m) / im.h);
      final dw = im.w * scale, dh = im.h * scale;
      page.graphics.drawImage(sf.PdfBitmap(im.jpg), Rect.fromLTWH((w - dw) / 2, (h - dh) / 2, dw, dh));
      p((i + 1) / jpegs.length);
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

// ---------- Dessin ----------

sf.PdfDocument _load(Uint8List bytes, {String? password}) {
  try {
    return sf.PdfDocument(inputBytes: bytes, password: password);
  } on ArgumentError catch (e) {
    if ('$e'.toLowerCase().contains('password')) throw ToolError(password == null ? 'encrypted' : 'wrongPassword');
    throw ToolError('unprocessable_file');
  } on Object {
    throw ToolError('unprocessable_file');
  }
}

bool _latin(String s) => RegExp(r'^[\x20-\x7e -ÿ]*$').hasMatch(s);

/// Police standard (latin) ou police intégrée (Inter) pour les autres alphabets.
sf.PdfFont _font(String text, double size, Uint8List? ttf, {bool bold = false}) {
  if (_latin(text) || ttf == null) {
    return sf.PdfStandardFont(sf.PdfFontFamily.helvetica, size, style: bold ? sf.PdfFontStyle.bold : sf.PdfFontStyle.regular);
  }
  return sf.PdfTrueTypeFont(ttf, size);
}

Future<File> protect(File f, String password, File out) async {
  if (password.isEmpty) throw ToolError('noPassword');
  final doc = _load(await f.readAsBytes());
  try {
    doc.security.algorithm = sf.PdfEncryptionAlgorithm.aesx256Bit;
    doc.security.userPassword = password;
    doc.security.ownerPassword = password;
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

Future<File> watermark(File f, Map<String, Object?> o, File out, Uint8List? ttf) async {
  final doc = _load(await f.readAsBytes());
  try {
    final text = '${o['text'] ?? ''}'.trim().isEmpty ? ' ' : '${o['text']}';
    final size = (o['size'] as num?)?.toDouble() ?? 48;
    final opacity = ((o['opacity'] as num?)?.toDouble() ?? 25) / 100;
    final font = _font(text, size, ttf, bold: true);
    final brush = sf.PdfSolidBrush(sf.PdfColor(115, 115, 128));
    for (var i = 0; i < doc.pages.count; i++) {
      final page = doc.pages[i];
      final g = page.graphics;
      final ps = page.size;
      final ts = font.measureString(text);
      final state = g.save();
      g.setTransparency(opacity);
      switch (o['position']) {
        case 'diagonal':
          g.translateTransform(ps.width / 2, ps.height / 2);
          g.rotateTransform(-math.atan2(ps.height, ps.width) * 180 / math.pi);
          g.drawString(text, font, brush: brush, bounds: Rect.fromLTWH(-ts.width / 2, -ts.height / 2, ts.width, ts.height));
        case 'top':
          g.drawString(text, font, brush: brush, bounds: Rect.fromLTWH((ps.width - ts.width) / 2, 30, ts.width, ts.height));
        case 'bottom':
          g.drawString(text, font, brush: brush, bounds: Rect.fromLTWH((ps.width - ts.width) / 2, ps.height - ts.height - 30, ts.width, ts.height));
        default:
          g.drawString(text, font, brush: brush, bounds: Rect.fromLTWH((ps.width - ts.width) / 2, (ps.height - ts.height) / 2, ts.width, ts.height));
      }
      g.restore(state);
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

Future<File> pageNumbers(File f, Map<String, Object?> o, String pageWord, File out, Uint8List? ttf) async {
  final doc = _load(await f.readAsBytes());
  try {
    final start = (o['start'] as num?)?.toInt() ?? 1;
    final count = doc.pages.count;
    final total = count + start - 1;
    const size = 11.0, margin = 24.0;
    final brush = sf.PdfSolidBrush(sf.PdfColor(51, 51, 64));
    final pos = '${o['position'] ?? 'bottom-center'}'.split('-');
    for (var i = 0; i < count; i++) {
      final n = start + i;
      final label = switch (o['style']) {
        'n-of-total' => '$n / $total',
        'page-n' => pageWord.replaceAll('{n}', '$n'),
        _ => '$n',
      };
      final font = _font(label, size, ttf);
      final page = doc.pages[i];
      final ps = page.size;
      final ts = font.measureString(label);
      final x = pos[1] == 'left' ? margin : pos[1] == 'right' ? ps.width - margin - ts.width : (ps.width - ts.width) / 2;
      final y = pos[0] == 'top' ? margin : ps.height - margin - ts.height;
      page.graphics.drawString(label, font, brush: brush, bounds: Rect.fromLTWH(x, y, ts.width + 2, ts.height));
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

/// Signature PNG placée en fraction de page (origine en haut à gauche).
Future<File> sign(File f, Uint8List png, ({int page, double x, double y, double w, double aspect}) place, String? dateText, File out) async {
  final doc = _load(await f.readAsBytes());
  try {
    final page = doc.pages[math.min(place.page, doc.pages.count - 1)];
    final ps = page.size;
    final w = place.w * ps.width, h = w / place.aspect;
    final x = place.x * ps.width, y = place.y * ps.height;
    page.graphics.drawImage(sf.PdfBitmap(png), Rect.fromLTWH(x, y, w, h));
    if (dateText != null && dateText.isNotEmpty) {
      final font = sf.PdfStandardFont(sf.PdfFontFamily.helvetica, 9);
      page.graphics.drawString(dateText, font, brush: sf.PdfSolidBrush(sf.PdfColor(51, 51, 64)), bounds: Rect.fromLTWH(x, y + h + 2, w * 2, 12));
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

/// Aperçu d'une page en PNG (vignettes).
Future<Uint8List> thumbnail(rx.PdfPage page, double width) async {
  final im = await renderPage(page, width / page.width);
  return Isolate.run(() => img.encodeJpg(im, quality: 80));
}

