import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Color, Rect, Size;

import 'package:image/image.dart' as img;
import 'package:pdfrx/pdfrx.dart' as rx;
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;

import 'text_image.dart';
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

/// Document ouvert pour y dessiner (Syncfusion).
sf.PdfDocument loadForDrawing(Uint8List bytes, {String? password}) {
  try {
    return sf.PdfDocument(inputBytes: bytes, password: password);
  } on ArgumentError catch (e) {
    if ('$e'.toLowerCase().contains('password')) throw ToolError(password == null ? 'encrypted' : 'wrongPassword');
    throw ToolError('unprocessable_file');
  } on Object {
    throw ToolError('unprocessable_file');
  }
}

/// Alphabet latin occidental : le seul des polices standard d'un PDF.
bool isWinAnsi(String s) => RegExp('^[\n\u0020-\u007e\u00a0-\u00ff€‘’“”–—…•]*\$').hasMatch(s);

/// Rectangle en fractions → points de la page affichée.
Rect scaled(Rect r, Size v) => Rect.fromLTWH(r.left * v.width, r.top * v.height, r.width * v.width, r.height * v.height);

/// Dessine dans le repère de la page telle qu'on la voit, même si elle est pivotée.
void upright(sf.PdfPage page, void Function(sf.PdfGraphics g, Size view) draw) {
  final g = page.graphics;
  final ps = page.size;
  final quarter = page.rotation.index;
  final state = g.save();
  switch (quarter) {
    case 1:
      g.translateTransform(0, ps.height);
      g.rotateTransform(-90);
    case 2:
      g.translateTransform(ps.width, ps.height);
      g.rotateTransform(180);
    case 3:
      g.translateTransform(ps.width, 0);
      g.rotateTransform(90);
  }
  draw(g, quarter.isOdd ? Size(ps.height, ps.width) : ps);
  g.restore(state);
}

/// Rectangle interne d'une page (champ de formulaire) → fractions de la page affichée.
Rect viewBox(sf.PdfPage page, Rect r) {
  final w = page.size.width, h = page.size.height;
  return switch (page.rotation.index) {
    1 => Rect.fromLTRB((h - r.bottom) / h, r.left / w, (h - r.top) / h, r.right / w),
    2 => Rect.fromLTRB((w - r.right) / w, (h - r.bottom) / h, (w - r.left) / w, (h - r.top) / h),
    3 => Rect.fromLTRB(r.top / h, (w - r.right) / w, r.bottom / h, (w - r.left) / w),
    _ => Rect.fromLTRB(r.left / w, r.top / h, r.right / w, r.bottom / h),
  };
}

/// Texte prêt à dessiner : police standard pour le latin occidental, image pour toutes les autres écritures.
Future<({Size size, void Function(sf.PdfGraphics g, double x, double y) draw})> _label(String text, double size, Color color, {bool bold = false}) async {
  if (isWinAnsi(text)) {
    final font = sf.PdfStandardFont(sf.PdfFontFamily.helvetica, size, style: bold ? sf.PdfFontStyle.bold : sf.PdfFontStyle.regular);
    final ts = font.measureString(text);
    final brush = sf.PdfSolidBrush(sf.PdfColor((color.r * 255).round(), (color.g * 255).round(), (color.b * 255).round()));
    return (size: ts, draw: (g, x, y) => g.drawString(text, font, brush: brush, bounds: Rect.fromLTWH(x, y, ts.width + 2, ts.height)));
  }
  final t = await textPng(text, size: size, color: color, bold: bold);
  final bmp = sf.PdfBitmap(t.png);
  return (size: Size(t.width, t.height), draw: (g, x, y) => g.drawImage(bmp, Rect.fromLTWH(x, y, t.width, t.height)));
}

Future<File> protect(File f, String password, File out) async {
  if (password.isEmpty) throw ToolError('noPassword');
  final doc = loadForDrawing(await f.readAsBytes());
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

Future<File> watermark(File f, Map<String, Object?> o, File out) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final text = '${o['text'] ?? ''}'.trim().isEmpty ? ' ' : '${o['text']}';
    final size = (o['size'] as num?)?.toDouble() ?? 48;
    final opacity = ((o['opacity'] as num?)?.toDouble() ?? 25) / 100;
    final label = await _label(text, size, const Color(0xFF737380), bold: true);
    final ts = label.size;
    for (var i = 0; i < doc.pages.count; i++) {
      upright(doc.pages[i], (g, v) {
        g.setTransparency(opacity);
        switch (o['position']) {
          case 'diagonal':
            g.translateTransform(v.width / 2, v.height / 2);
            g.rotateTransform(-math.atan2(v.height, v.width) * 180 / math.pi);
            label.draw(g, -ts.width / 2, -ts.height / 2);
          case 'top':
            label.draw(g, (v.width - ts.width) / 2, 30);
          case 'bottom':
            label.draw(g, (v.width - ts.width) / 2, v.height - ts.height - 30);
          default:
            label.draw(g, (v.width - ts.width) / 2, (v.height - ts.height) / 2);
        }
      });
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

/// Logo en filigrane sur toutes les pages ; [o] : opacity, position, scale (largeur en % de la page).
Future<File> watermarkImage(File f, Uint8List png, double aspect, Map<String, Object?> o, File out) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final bmp = sf.PdfBitmap(png);
    final diagonal = o['position'] == 'diagonal';
    for (var i = 0; i < doc.pages.count; i++) {
      upright(doc.pages[i], (g, v) {
        g.setTransparency(((o['opacity'] as num?)?.toDouble() ?? 25) / 100);
        final w = math.min(v.width * ((o['scale'] as num?)?.toDouble() ?? 30) / 100, v.height * 0.94 * aspect), h = w / aspect;
        final y = switch (o['position']) { 'top' => 0.03 * v.height, 'bottom' => 0.97 * v.height - h, _ => (v.height - h) / 2 };
        g.drawImage(bmp, Rect.fromLTWH((v.width - w) / 2, diagonal ? (v.height - h) / 2 : y, w, h));
      });
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

Future<File> pageNumbers(File f, Map<String, Object?> o, String pageWord, File out) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final start = (o['start'] as num?)?.toInt() ?? 1;
    final count = doc.pages.count;
    final total = count + start - 1;
    const margin = 24.0;
    final pos = '${o['position'] ?? 'bottom-center'}'.split('-');
    for (var i = 0; i < count; i++) {
      final n = start + i;
      final label = await _label(switch (o['style']) {
        'n-of-total' => '$n / $total',
        'page-n' => pageWord.replaceAll('{n}', '$n'),
        _ => '$n',
      }, 11, const Color(0xFF333340));
      final ts = label.size;
      upright(doc.pages[i], (g, v) {
        final x = pos[1] == 'left' ? margin : pos[1] == 'right' ? v.width - margin - ts.width : (v.width - ts.width) / 2;
        label.draw(g, x, pos[0] == 'top' ? margin : v.height - margin - ts.height);
      });
    }
    await out.writeAsBytes(await doc.save());
    return out;
  } finally {
    doc.dispose();
  }
}

typedef Initials = ({Uint8List png, double aspect, String corner});

/// Signature PNG placée en fraction de page (origine en haut à gauche), et paraphe sur les autres pages.
Future<File> sign(File f, Uint8List? png, ({int page, double x, double y, double w, double aspect}) place, String? dateText, File out, {Initials? initials}) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final signed = math.min(place.page, doc.pages.count - 1);
    // Une police de PDF ne couvre que l'alphabet latin : ailleurs, la date est dessinée par Android.
    final date = dateText ?? '';
    final image = date.isEmpty || date.codeUnits.every((c) => c < 256) ? null : await textPng(date, size: 9, color: const Color(0xFF333340));
    final font = sf.PdfStandardFont(sf.PdfFontFamily.helvetica, 9);
    final dw = image?.width ?? font.measureString(date).width;
    void drawDate(sf.PdfGraphics g, double x, double y) {
      if (image != null) {
        g.drawImage(sf.PdfBitmap(image.png), Rect.fromLTWH(x, y, image.width, image.height));
      } else if (date.isNotEmpty) {
        g.drawString(date, font, brush: sf.PdfSolidBrush(sf.PdfColor(51, 51, 64)), bounds: Rect.fromLTWH(x, y, dw + 4, 12));
      }
    }

    if (png != null) {
      upright(doc.pages[signed], (g, v) {
        final w = place.w * v.width, h = w / place.aspect;
        final x = place.x * v.width, y = place.y * v.height;
        g.drawImage(sf.PdfBitmap(png), Rect.fromLTWH(x, y, w, h));
        drawDate(g, x, y + h + 2);
      });
    }
    if (initials != null) {
      final bmp = sf.PdfBitmap(initials.png);
      for (var i = 0; i < doc.pages.count; i++) {
        if (png != null && i == signed) continue;
        upright(doc.pages[i], (g, v) {
          // Hauteur d'un paraphe manuscrit : environ 9 mm, sans dépasser 18 % de la largeur.
          final w = math.min(0.18 * v.width, 26 * initials.aspect), h = w / initials.aspect;
          final x = switch (initials.corner) { 'bottom-left' => 24.0, 'bottom-center' => (v.width - w) / 2, _ => v.width - 24 - w };
          g.drawImage(bmp, Rect.fromLTWH(x, v.height - 20 - h, w, h));
          // Sans signature, la date accompagne le paraphe, juste au-dessus.
          if (png == null) {
            final dx = switch (initials.corner) { 'bottom-left' => x, 'bottom-center' => (v.width - dw) / 2, _ => v.width - 24 - dw };
            drawDate(g, dx, v.height - 34 - h);
          }
        });
      }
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

