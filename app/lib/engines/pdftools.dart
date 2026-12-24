// ignore_for_file: implementation_imports
import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' show Color, Offset, Rect, Size;

import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image/image.dart' as img;
import 'package:pdfium_dart/pdfium_dart.dart' as pdfium;
import 'package:pdfrx_engine/src/native/pdfium.dart' as lib;
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;
import 'package:syncfusion_flutter_pdf/src/pdf/implementation/pages/pdf_page.dart' show PdfPageHelper;
import 'package:syncfusion_flutter_pdf/src/pdf/implementation/pdf_document/pdf_document.dart' show PdfDocumentHelper;
import 'package:syncfusion_flutter_pdf/src/pdf/implementation/pdf_document/pdf_document_information.dart' show PdfDocumentInformationHelper;
import 'package:syncfusion_flutter_pdf/src/pdf/implementation/primitives/pdf_dictionary.dart' show PdfDictionary;

import 'ai.dart' show scriptFor, tidy;
import 'pdf.dart';
import 'text_image.dart';
import 'types.dart';

/// Outils PDF ajoutés en 1.1 : texte, métadonnées, formulaires, annotations, OCR.
/// Les positions sont des fractions de la page telle qu'on la voit (rotation comprise), origine en haut à gauche.

sf.PdfColor _color(Color c) => sf.PdfColor((c.r * 255).round(), (c.g * 255).round(), (c.b * 255).round());

Future<File> _save(sf.PdfDocument doc, File out) async {
  await out.writeAsBytes(await doc.save());
  return out;
}

/// Syncfusion ajoute ses changements à la fin du fichier : l'ancienne version y reste lisible.
/// PDFium réécrit ici le document sans les objets devenus inutiles.
Future<File> _rewrite(File f) async {
  final doc = await openPdf(f);
  try {
    return await f.writeAsBytes(await doc.encodePdf());
  } finally {
    await doc.dispose();
  }
}

/* ---------- Texte ---------- */

Future<String> readText(File f, {void Function(double)? onProgress}) async {
  final doc = await openPdf(f);
  try {
    final parts = <String>[];
    for (var i = 0; i < doc.pages.length; i++) {
      parts.add(((await doc.pages[i].loadText())?.fullText ?? '').replaceAll('\r', '').trim());
      onProgress?.call((i + 1) / doc.pages.length);
    }
    return tidy(parts.join('\n\n').replaceAll('\u0000', ''));
  } finally {
    await doc.dispose();
  }
}

/* ---------- Annotations ---------- */

enum MarkType { highlight, text, image }

class Mark {
  const Mark({required this.id, required this.type, required this.page, required this.box, this.text = '', this.size = 14, this.color = const Color(0xFF111827), this.png, this.aspect = 1, this.opacity = 1, this.allPages = false});
  final int id;
  final MarkType type;
  final int page;
  /// Pour un texte, seul le coin haut gauche compte.
  final Rect box;
  final String text;
  /// Taille du texte en points.
  final double size;
  final Color color;
  final Uint8List? png;
  final double aspect;
  final double opacity;
  final bool allPages;

  Mark copyWith({Rect? box, String? text, double? size, Color? color, double? opacity, bool? allPages}) => Mark(
        id: id, type: type, page: page, png: png, aspect: aspect,
        box: box ?? this.box, text: text ?? this.text, size: size ?? this.size, color: color ?? this.color, opacity: opacity ?? this.opacity, allPages: allPages ?? this.allPages,
      );
}

Future<File> annotate(File f, List<Mark> marks, File out) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    // Le surlignage d'abord : le texte et les tampons restent au-dessus.
    final order = [...marks.where((m) => m.type == MarkType.highlight), ...marks.where((m) => m.type != MarkType.highlight)];
    for (final m in order) {
      if (m.page >= doc.pages.count) continue;
      final page = doc.pages[m.page];
      switch (m.type) {
        case MarkType.highlight:
          upright(page, (g, v) {
            g.setTransparency(0.45, mode: sf.PdfBlendMode.multiply);
            g.drawRectangle(brush: sf.PdfSolidBrush(_color(m.color)), bounds: scaled(m.box, v));
          });
        case MarkType.text:
          if (m.text.trim().isEmpty) continue;
          if (isWinAnsi(m.text)) {
            final font = sf.PdfStandardFont(sf.PdfFontFamily.helvetica, m.size);
            upright(page, (g, v) {
              final lines = m.text.split('\n');
              for (var i = 0; i < lines.length; i++) {
                g.drawString(lines[i], font, brush: sf.PdfSolidBrush(_color(m.color)),
                    bounds: Rect.fromLTWH(m.box.left * v.width, m.box.top * v.height + i * m.size * 1.25, 0, 0));
              }
            });
          } else {
            final t = await textPng(m.text, size: m.size, color: m.color);
            upright(page, (g, v) => g.drawImage(sf.PdfBitmap(t.png), Rect.fromLTWH(m.box.left * v.width, m.box.top * v.height, t.width, t.height)));
          }
        case MarkType.image:
          final bmp = sf.PdfBitmap(m.png!);
          for (var i = 0; i < doc.pages.count; i++) {
            if (!m.allPages && i != m.page) continue;
            upright(doc.pages[i], (g, v) {
              if (m.opacity < 1) g.setTransparency(m.opacity);
              final w = m.box.width * v.width;
              g.drawImage(bmp, Rect.fromLTWH(m.box.left * v.width, m.box.top * v.height, w, w / m.aspect));
            });
          }
      }
    }
    return await _save(doc, out);
  } finally {
    doc.dispose();
  }
}

/* ---------- Aplatir ---------- */

/// Champs et annotations fondus dans la page par PDFium, avec l'apparence exacte qu'ils ont à l'écran.
Future<File> flatten(File f, File out) async {
  final src = await openPdf(f);
  try {
    final ok = await src.useNativeDocumentHandle((address) {
      final handle = pdfium.FPDF_DOCUMENT.fromAddress(address);
      for (var i = 0; i < lib.pdfium.FPDF_GetPageCount(handle); i++) {
        final page = lib.pdfium.FPDF_LoadPage(handle, i);
        if (page.address == 0) return false;
        final r = lib.pdfium.FPDFPage_Flatten(page, 0 /* FLAT_NORMALDISPLAY */);
        lib.pdfium.FPDF_ClosePage(page);
        if (r == 0) return false;
      }
      return true;
    });
    if (!ok) throw ToolError('unprocessable_file');
    await out.writeAsBytes(await src.encodePdf());
  } finally {
    await src.dispose();
  }
  // Le formulaire n'a plus de champ sur les pages : on retire aussi sa description.
  final doc = loadForDrawing(await out.readAsBytes());
  try {
    final catalog = PdfDocumentHelper.getHelper(doc).catalog;
    if (!catalog.containsKey('AcroForm')) return out;
    catalog.remove('AcroForm');
    await _save(doc, out);
  } finally {
    doc.dispose();
  }
  return _rewrite(out);
}

/* ---------- Métadonnées ---------- */

typedef PdfMeta = ({String title, String author, String subject, String keywords, String creator, String producer, DateTime? created, DateTime? modified});

Future<PdfMeta> readMeta(File f) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final d = doc.documentInformation;
    // Date absente : la bibliothèque répond « maintenant ».
    DateTime? date(DateTime v) => DateTime.now().difference(v).abs() < const Duration(seconds: 5) ? null : v;
    return (title: d.title, author: d.author, subject: d.subject, keywords: d.keywords, creator: d.creator, producer: d.producer, created: date(d.creationDate), modified: date(d.modificationDate));
  } finally {
    doc.dispose();
  }
}

/// Réécrit titre, auteur, sujet et mots-clés, ou efface tout. Le paquet XMP, qui répète ces informations,
/// est retiré dans les deux cas.
Future<File> writeMeta(File f, Map<String, Object?> o, File out) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final erase = o['action'] == 'erase';
    final info = doc.documentInformation;
    final catalog = PdfDocumentHelper.getHelper(doc).catalog;
    for (final d in [catalog, for (var i = 0; i < doc.pages.count; i++) PdfPageHelper.getHelper(doc.pages[i]).dictionary]) {
      for (final key in ['Metadata', if (erase) ...['PieceInfo', 'LastModified']]) {
        if (d != null && d.containsKey(key)) d.remove(key);
      }
    }
    final dict = PdfDocumentInformationHelper.getHelper(info).element! as PdfDictionary;
    if (erase) {
      for (final key in [...dict.items!.keys]) {
        dict.remove(key);
      }
    } else {
      void set(String key, Object? v) {
        // Retirer d'abord : modifier une chaîne déjà lue n'écrit rien.
        dict.remove(key);
        if ('${v ?? ''}'.isNotEmpty) dict.setString(key, '$v');
      }

      set('Title', o['title']);
      set('Author', o['author']);
      set('Subject', o['subject']);
      set('Keywords', o['keywords']);
      dict.setDateTime('ModDate', DateTime.now());
    }
    await _save(doc, out);
  } finally {
    doc.dispose();
  }
  return _rewrite(out);
}

/* ---------- Formulaires ---------- */

enum FormKind { text, multiline, check, radio, select }

typedef FormWidget = ({int page, Rect box, String? choice});

class FormFieldInfo {
  const FormFieldInfo(this.index, this.name, this.kind, this.value, this.widgets, {this.options = const [], this.maxLength = 0, this.readOnly = false});
  final int index;
  final String name;
  final FormKind kind;
  /// Texte, choix sélectionné, ou booléen pour une case.
  final Object value;
  final List<FormWidget> widgets;
  final List<String> options;
  final int maxLength;
  final bool readOnly;
}

Future<List<FormFieldInfo>> readForm(File f) async {
  final doc = loadForDrawing(await f.readAsBytes());
  try {
    final out = <FormFieldInfo>[];
    final fields = doc.form.fields;
    for (var i = 0; i < fields.count; i++) {
      final x = fields[i];
      final page = x.page;
      if (page == null) continue;
      final n = doc.pages.indexOf(page);
      if (n < 0) continue;
      FormWidget at(Rect r, [String? choice]) => (page: n, box: viewBox(page, r), choice: choice);
      final name = x.name ?? '';
      switch (x) {
        case sf.PdfTextBoxField():
          out.add(FormFieldInfo(i, name, x.multiline ? FormKind.multiline : FormKind.text, x.text, [at(x.bounds)], maxLength: x.maxLength, readOnly: x.readOnly));
        case sf.PdfCheckBoxField():
          out.add(FormFieldInfo(i, name, FormKind.check, x.isChecked, [at(x.bounds)], readOnly: x.readOnly));
        case sf.PdfRadioButtonListField():
          final items = [for (var k = 0; k < x.items.count; k++) x.items[k]];
          out.add(FormFieldInfo(i, name, FormKind.radio, x.selectedIndex >= 0 ? '${x.selectedIndex}' : '', [for (final (k, it) in items.indexed) at(it.bounds, '$k')], options: [for (final it in items) it.value], readOnly: x.readOnly));
        case sf.PdfComboBoxField():
          final items = [for (var k = 0; k < x.items.count; k++) x.items[k].text];
          out.add(FormFieldInfo(i, name, FormKind.select, x.selectedIndex >= 0 ? items[x.selectedIndex] : '', [at(x.bounds)], options: items, readOnly: x.readOnly));
        case sf.PdfListBoxField():
          final items = [for (var k = 0; k < x.items.count; k++) x.items[k].text];
          final sel = x.selectedIndexes;
          out.add(FormFieldInfo(i, name, FormKind.select, sel.isEmpty || sel.first < 0 ? '' : items[sel.first], [at(x.bounds)], options: items, readOnly: x.readOnly));
        default:
          break;
      }
    }
    return out;
  } finally {
    doc.dispose();
  }
}

/// Alphabets couverts par la police embarquée (Inter) : latin étendu, vietnamien, grec, cyrillique.
bool _inInter(String s) => RegExp('^[\n\u0020-\u024f\u0370-\u052f\u1e00-\u1eff\u2000-\u206f\u20ac]*\$').hasMatch(s);

/// [values] : index du champ → valeur. Un texte dans une écriture que le PDF ne sait pas porter
/// (arabe, chinois, hindi…) est écrit en image à la place du champ.
Future<File> fillForm(File f, Map<int, Object> values, bool flat, File out, Uint8List? ttf) async {
  final doc = loadForDrawing(await f.readAsBytes());
  final images = <({int page, Rect box, String text, bool multi})>[];
  try {
    final fields = doc.form.fields;
    for (final e in values.entries) {
      final x = fields[e.key];
      if (x.readOnly) continue;
      final v = e.value;
      switch (x) {
        case sf.PdfTextBoxField():
          final text = '$v';
          if (text == x.text) continue;
          if (text.isNotEmpty && !isWinAnsi(text) && !(ttf != null && _inInter(text))) {
            images.add((page: doc.pages.indexOf(x.page!), box: viewBox(x.page!, x.bounds), text: text, multi: x.multiline));
            x.text = '';
            x.flatten();
            continue;
          }
          final size = _fit(text, x.bounds.size, x.multiline);
          x.font = isWinAnsi(text) ? sf.PdfStandardFont(sf.PdfFontFamily.helvetica, size) : sf.PdfTrueTypeFont(ttf!, size);
          x.text = text;
        case sf.PdfCheckBoxField():
          if (x.isChecked != (v == true)) x.isChecked = v == true;
        case sf.PdfRadioButtonListField():
          final i = int.tryParse('$v') ?? -1;
          if (i >= 0 && i != x.selectedIndex) x.selectedIndex = i;
        case sf.PdfComboBoxField():
          for (var k = 0; k < x.items.count; k++) {
            if (x.items[k].text == v && k != x.selectedIndex) x.selectedIndex = k;
          }
        case sf.PdfListBoxField():
          for (var k = 0; k < x.items.count; k++) {
            if (x.items[k].text == v) x.selectedIndexes = [k];
          }
        default:
          break;
      }
    }
    await _save(doc, out);
  } finally {
    doc.dispose();
  }
  if (flat) await flatten(await out.rename('${out.path}.tmp'), out).whenComplete(() => File('${out.path}.tmp').deleteSync());
  if (images.isEmpty) return out;
  final again = loadForDrawing(await out.readAsBytes());
  try {
    for (final x in images) {
      final page = again.pages[x.page];
      late Size view;
      upright(page, (_, v) => view = v);
      final r = scaled(x.box, view);
      var size = x.multi ? 11.0 : (r.height * 0.6).clamp(6, 14).toDouble();
      var t = await textPng(x.text, size: size, color: const Color(0xFF000000));
      if (t.width > r.width - 4) {
        size = math.max(4, size * (r.width - 4) / t.width);
        t = await textPng(x.text, size: size, color: const Color(0xFF000000));
      }
      final left = directionOf(x.text).index == 0 ? r.right - 2 - t.width : r.left + 2;
      final top = x.multi ? r.top + 2 : r.top + (r.height - t.height) / 2;
      upright(page, (g, _) => g.drawImage(sf.PdfBitmap(t.png), Rect.fromLTWH(left, top, t.width, t.height)));
    }
    return await _save(again, out);
  } finally {
    again.dispose();
  }
}

double _fit(String text, Size box, bool multi) {
  if (multi) return 11;
  final size = (box.height * 0.6).clamp(6, 14).toDouble();
  final w = sf.PdfStandardFont(sf.PdfFontFamily.helvetica, size).measureString(isWinAnsi(text) ? text : 'n' * text.length).width;
  return w > box.width - 6 ? math.max(4, size * (box.width - 6) / w) : size;
}

/* ---------- OCR d'un PDF scanné ---------- */

const _minText = 15;

/// Reconnaît le texte des pages scannées avec ML Kit. Avec [out], écrit un PDF identique à l'œil
/// dont le texte se cherche et se copie ; sinon, seulement le texte.
Future<String> ocrPdf(File f, String lang, Directory dir, Progress p, bool Function() cancelled, {File? out, Uint8List? devanagari, Uint8List? inter}) async {
  final src = await openPdf(f);
  final recognizer = TextRecognizer(script: scriptFor(lang));
  final tmp = File('${dir.path}/.ocr.jpg');
  final found = <int, ({List<TextLine> lines, double w, double h})>{};
  final texts = <String>[];
  try {
    final scanned = <int>[];
    for (var i = 0; i < src.pages.length; i++) {
      final s = (await src.pages[i].loadText())?.fullText ?? '';
      if (s.replaceAll(RegExp(r'\s'), '').length < _minText) scanned.add(i);
    }
    if (scanned.isEmpty) throw ToolError('already_text');
    for (final (n, i) in scanned.indexed) {
      if (cancelled()) throw ToolError('cancelled');
      p(n / scanned.length, '${n + 1}/${scanned.length}');
      final page = src.pages[i];
      // 200 dpi, sans dépasser 3000 px : au-delà, l'OCR ralentit sans lire mieux.
      final im = await renderPage(page, math.min(200 / 72, 3000 / math.max(page.width, page.height)));
      await tmp.writeAsBytes(await Isolate.run(() => img.encodeJpg(im, quality: 92)));
      final r = await recognizer.processImage(InputImage.fromFilePath(tmp.path));
      final text = tidy(r.text);
      if (text.isEmpty) continue;
      texts.add(text);
      found[i] = (lines: [for (final b in r.blocks) ...b.lines], w: im.width.toDouble(), h: im.height.toDouble());
    }
  } finally {
    await recognizer.close();
    await src.dispose();
    if (tmp.existsSync()) tmp.deleteSync();
  }
  if (texts.isEmpty) throw ToolError('ocr_empty');
  if (out != null) {
    final doc = loadForDrawing(await f.readAsBytes());
    try {
      for (final e in found.entries) {
        final words = [
          for (final l in e.value.lines)
            for (final w in l.elements)
              (text: w.text, box: Rect.fromLTRB(w.boundingBox.left / e.value.w, w.boundingBox.top / e.value.h, w.boundingBox.right / e.value.w, w.boundingBox.bottom / e.value.h)),
        ];
        drawInvisible(doc.pages[e.key], words, lang, devanagari: devanagari, inter: inter);
      }
      await _save(doc, out);
    } finally {
      doc.dispose();
    }
  }
  p(1);
  return texts.join('\n\n');
}

/// Pose des mots invisibles à leur place sur la page : elle ne change pas d'aspect, mais se laisse chercher et copier.
void drawInvisible(sf.PdfPage page, List<({String text, Rect box})> words, String lang, {Uint8List? devanagari, Uint8List? inter}) {
  final fonts = <String, sf.PdfFont Function(double)>{};
  sf.PdfFont font(String s, double size) {
    final key = isWinAnsi(s) ? 'std' : RegExp('[\u0900-\u097f]').hasMatch(s) ? 'hi' : RegExp('[\u3040-\u30ff]').hasMatch(s) || (lang == 'ja' && RegExp('[\u4e00-\u9fff]').hasMatch(s)) ? 'ja' : RegExp('[\u2e80-\u9fff\uf900-\uffef]').hasMatch(s) ? 'zh' : 'ttf';
    return (fonts[key] ??= switch (key) {
      'hi' when devanagari != null => (x) => sf.PdfTrueTypeFont(devanagari, x),
      'ja' => (x) => sf.PdfCjkStandardFont(sf.PdfCjkFontFamily.heiseiKakuGothicW5, x),
      'zh' => (x) => sf.PdfCjkStandardFont(sf.PdfCjkFontFamily.sinoTypeSongLight, x),
      'ttf' when inter != null => (x) => sf.PdfTrueTypeFont(inter, x),
      _ => (x) => sf.PdfStandardFont(sf.PdfFontFamily.helvetica, x),
    })(size);
  }

  upright(page, (g, v) {
    g.setTransparency(0);
    for (final w in words) {
      final text = w.text.trim();
      if (text.isEmpty) continue;
      final r = scaled(w.box, v);
      final base = font(text, 10).measureString(text);
      if (base.width <= 0) continue;
      // La largeur du mot prime : la sélection couvre alors exactement ce qui est écrit sur le scan.
      final size = (10 * r.width / base.width).clamp(1.0, math.max(2.0, r.height * 1.6)).toDouble();
      final fnt = font(text, size);
      g.drawString(text, fnt, brush: sf.PdfSolidBrush(sf.PdfColor(0, 0, 0)), bounds: Offset(r.left, r.top + (r.height - fnt.height) / 2) & Size.zero);
    }
  });
}
