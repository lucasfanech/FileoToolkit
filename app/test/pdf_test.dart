import 'dart:io';
import 'dart:ui';

import 'package:fileo/engines/pdf.dart' as pdf;
import 'package:fileo/engines/pdftools.dart';
import 'package:fileo/engines/text_image.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;

import 'support.dart';

/// Formulaire d'une page : un champ de texte, une case à cocher et des métadonnées.
Future<File> makeForm(Directory dir, {sf.PdfPageRotateAngle rotate = sf.PdfPageRotateAngle.rotateAngle0}) async {
  final doc = sf.PdfDocument()..pageSettings.rotate = rotate;
  doc.documentInformation
    ..title = 'Titre secret'
    ..author = 'Jeanne';
  final page = doc.pages.add();
  page.graphics.drawString('Contrat', sf.PdfStandardFont(sf.PdfFontFamily.helvetica, 12), bounds: const Rect.fromLTWH(0, 0, 200, 20));
  doc.form.fields
    ..add(sf.PdfTextBoxField(page, 'nom', const Rect.fromLTWH(20, 40, 200, 24)))
    ..add(sf.PdfCheckBoxField(page, 'accord', const Rect.fromLTWH(20, 80, 16, 16)));
  final f = File('${dir.path}/form.pdf')..writeAsBytesSync(await doc.save());
  doc.dispose();
  return f;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final skip = !initPdfium();
  late Directory dir;
  final inter = File('assets/fonts/Inter-Regular.ttf').readAsBytesSync();
  final devanagari = File('assets/fonts/NotoSansDevanagari-Regular.ttf').readAsBytesSync();
  setUpAll(loadFonts);
  setUp(() => dir = Directory.systemTemp.createTempSync('fileo_pdf'));
  tearDown(() => dir.deleteSync(recursive: true));

  // Le dessin de texte et PDFium travaillent en temps réel : hors de l'horloge simulée.
  void pdfTest(String name, Future<void> Function() body) => testWidgets(name, (tester) => tester.runAsync(body), skip: skip);

  pdfTest('métadonnées : modifier garde le reste, effacer ne laisse rien', () async {
    final f = await makeForm(dir), out = File('${dir.path}/out.pdf');
    await writeMeta(f, {'action': 'edit', 'title': 'Rapport 报告', 'author': '', 'subject': 'S', 'keywords': 'a, b'}, out);
    final m = await readMeta(out);
    expect((m.title, m.author, m.subject, m.keywords), ('Rapport 报告', '', 'S', 'a, b'));
    await writeMeta(f, {'action': 'erase'}, out);
    final e = await readMeta(out);
    expect('${e.title}${e.author}${e.creator}${e.producer}', '');
    expect(String.fromCharCodes(out.readAsBytesSync()), isNot(contains('Jeanne')));
    expect(await readForm(out), hasLength(2));
  });

  pdfTest('formulaire : remplir, garder modifiable ou figer', () async {
    final f = await makeForm(dir);
    final fields = await readForm(f);
    expect([for (final x in fields) (x.name, x.kind)], [('nom', FormKind.text), ('accord', FormKind.check)]);
    final a = await fillForm(f, {0: 'Łucja Żak', 1: true}, false, File('${dir.path}/a.pdf'), inter);
    expect([for (final x in await readForm(a)) x.value], ['Łucja Żak', true]);
    final b = await fillForm(f, {0: 'Łucja Żak', 1: true}, true, File('${dir.path}/b.pdf'), inter);
    expect(await readForm(b), isEmpty);
    expect(await readText(b), allOf(contains('Contrat'), contains('Łucja Żak')));
    // Aplatir un formulaire déjà rempli garde aussi les lettres hors alphabet latin de base.
    final c = await flatten(a, File('${dir.path}/c.pdf'));
    expect(await readText(c), contains('Łucja Żak'));
  });

  for (final angle in sf.PdfPageRotateAngle.values) {
    pdfTest('annotations et signature sur une page tournée (${angle.name})', () async {
      final f = await makeForm(dir, rotate: angle);
      final stamp = await stampPng('Payé', const Color(0xFFC81E1E));
      final a = await annotate(f, [
        const Mark(id: 1, type: MarkType.highlight, page: 0, box: Rect.fromLTWH(.1, .1, .3, .05), color: Color(0xFFFFE14D)),
        const Mark(id: 2, type: MarkType.text, page: 0, box: Rect.fromLTWH(.1, .5, 0, 0), text: 'Vérifié'),
        Mark(id: 3, type: MarkType.image, page: 0, box: const Rect.fromLTWH(.5, .7, .3, .1), png: stamp.png, aspect: stamp.aspect),
      ], File('${dir.path}/a.pdf'));
      expect(await readText(a), contains('Vérifié'));
      final s = await pdf.sign(a, stamp.png, (page: 0, x: .1, y: .8, w: .3, aspect: stamp.aspect), '2026-12-24', File('${dir.path}/s.pdf'),
          initials: (png: stamp.png, aspect: stamp.aspect, corner: 'bottom-right'));
      expect(await readText(s), contains('2026-12-24'));
      // Paraphe seul : la date est écrite à côté, même quand la police du PDF ne sait pas l'écrire.
      const place = (page: 0, x: .1, y: .8, w: .3, aspect: 3.0);
      final initials = (png: stamp.png, aspect: stamp.aspect, corner: 'bottom-right');
      final only = await pdf.sign(f, null, place, '24 déc. 2026', File('${dir.path}/i.pdf'), initials: initials);
      expect(await readText(only), contains('24 déc. 2026'));
      final ja = await pdf.sign(f, null, place, '2026年12月24日', File('${dir.path}/j.pdf'), initials: initials);
      expect(ja.lengthSync(), greaterThan(f.lengthSync()));
      // Le surlignage tombe à l'endroit demandé, tel que la page s'affiche.
      final doc = await pdf.openPdf(a);
      final im = await pdf.renderPage(doc.pages[0], 1);
      await doc.dispose();
      final p = im.getPixel((im.width * .35).round(), (im.height * .125).round());
      expect(p.r, greaterThan(240));
      expect(p.b, lessThan(230));
      expect(im.getPixel((im.width * .45).round(), (im.height * .125).round()).b, 255);
    });
  }

  pdfTest('texte invisible d’un scan : cherchable dans toutes les écritures', () async {
    final doc = sf.PdfDocument();
    final words = ['Bonjour', 'नमस्ते', '中文', 'Łódź', 'Привет'];
    drawInvisible(doc.pages.add(), [for (final (i, w) in words.indexed) (text: w, box: Rect.fromLTWH(.1, .1 + i * .1, .2, .03))], 'zh', devanagari: devanagari, inter: inter);
    final f = File('${dir.path}/o.pdf')..writeAsBytesSync(await doc.save());
    doc.dispose();
    final text = await readText(f);
    for (final w in words) {
      expect(text, contains(w));
    }
  });
}
