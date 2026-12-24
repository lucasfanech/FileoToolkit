import 'dart:io';
import 'dart:ui';

import 'package:ffmpeg_kit_flutter_new_audio/ffmpeg_kit.dart';
import 'package:ffmpeg_kit_flutter_new_audio/return_code.dart';
import 'package:fileo/engines/ai.dart' as ai;
import 'package:fileo/engines/media.dart' as media;
import 'package:fileo/engines/pdf.dart' as pdf;
import 'package:fileo/engines/pdftools.dart' as pdftools;
import 'package:fileo/engines/run.dart';
import 'package:fileo/engines/text_image.dart';
import 'package:fileo/engines/types.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdfrx/pdfrx.dart';
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;

/// Moteurs qui dépendent d'Android (FFmpeg, MediaCodec, ML Kit, PDFium), sur un émulateur ou un téléphone :
/// `flutter test integration_test`
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  late Directory dir;
  late InFile clip, mute, tone, scan;

  Future<void> ff(List<String> args) async {
    final s = await FFmpegKit.executeWithArguments(['-y', ...args]);
    if (!ReturnCode.isSuccess(await s.getReturnCode())) fail((await s.getAllLogsAsString())!);
  }

  InFile file(String name) => InFile(File('${dir.path}/$name'), name, mimeOf(name), name.split('.').last);

  setUpAll(() async {
    await pdfrxFlutterInitialize();
    dir = Directory('${(await getTemporaryDirectory()).path}/it')..createSync(recursive: true);
    const h264 = ['-c:v', 'mpeg4', '-b:v', '1500k', '-pix_fmt', 'yuv420p'];
    clip = file('clip.mp4');
    mute = file('mute.mp4');
    tone = file('tone.mp3');
    await ff(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=d=3', ...h264, '-c:a', 'aac', clip.file.path]);
    await ff(['-f', 'lavfi', '-i', 'testsrc=s=360x640:r=25:d=2', ...h264, mute.file.path]);
    await ff(['-f', 'lavfi', '-i', 'sine=d=3', '-c:a', 'libmp3lame', tone.file.path]);
    // « Scan » : une page dont le texte n'est qu'une image.
    final t = await textPng('FACTURE Dupont\nTotal 120 euros', size: 28, color: const Color(0xFF000000));
    final doc = sf.PdfDocument();
    doc.pages.add().graphics.drawImage(sf.PdfBitmap(t.png), Rect.fromLTWH(20, 60, t.width, t.height));
    scan = file('scan.pdf')..file.writeAsBytesSync(await doc.save());
    doc.dispose();
  });
  tearDownAll(() => dir.deleteSync(recursive: true));

  Future<List<OutFile>> run(String id, List<InFile> files, [Map<String, Object?> options = const {}, Extra extra = const {}]) =>
      runLocal(LocalRun(toolId: id, files: files, options: options, extra: extra, labels: const {'lang': 'fr'},
          dir: Directory('${dir.path}/$id')..createSync()), (_, [_]) {}, () => false);

  void video(String id, List<InFile> Function() files, Map<String, Object?> options, (int, int) size, double seconds) =>
      testWidgets(id, (tester) async {
        final out = await run(id, files(), options);
        final p = await media.probe(out.single.file.path);
        expect((p.width, p.height), size);
        expect(p.duration, closeTo(seconds, .4));
      });

  video('video.rotate', () => [clip], {'rotate': '90', 'flip': 'none'}, (360, 640), 3);
  video('video.speed', () => [clip], {'speed': '2'}, (640, 360), 1.5);
  video('video.crop', () => [clip], {'ratio': '1:1', 'focus': 50}, (360, 360), 3);
  video('video.merge', () => [clip, mute], {}, (640, 360), 5);

  // Outils plus anciens qui passent par le même encodeur : jamais de vidéo sans image.
  video('video.compress', () => [clip], {'targetMb': 5}, (640, 360), 3);
  video('video.convert', () => [clip], {'to': 'mkv'}, (640, 360), 3);
  video('video.trim', () => [clip], {'start': '1', 'end': '2'}, (640, 360), 1);

  for (final (id, o, seconds) in [('audio.speed', {'speed': '1.5'}, 2.0), ('audio.normalize', {'loudness': '-14'}, 3.0)]) {
    testWidgets(id, (tester) async => expect(await media.durationOf((await run(id, [tone], o)).single.file.path), closeTo(seconds, .4)));
  }
  testWidgets('audio.merge', (tester) async => expect(await media.durationOf((await run('audio.merge', [tone, tone], {'to': 'mp3'})).single.file.path), closeTo(6, .4)));

  testWidgets('piste de sous-titres : MP4 et MKV', (tester) async {
    final srt = File('${dir.path}/s.srt')..writeAsStringSync('1\n00:00:00,000 --> 00:00:02,000\nÉté\n');
    for (final mkv in [false, true]) {
      final v = await media.addSubtitleTrack(clip, srt, dir, 'st', (_, [_]) {}, () => false, mkv: mkv);
      final p = await media.probe(v.file.path);
      expect((v.name, p.subtitles, p.audio), (mkv ? 'st.mkv' : 'st.mp4', true, true));
    }
  });

  testWidgets('pdf.ocr : le scan devient cherchable, sans changer d’aspect', (tester) async {
    expect(await pdftools.readText(scan.file), isEmpty);
    final out = await run('pdf.ocr', [scan]);
    expect(await pdftools.readText(out.single.file), allOf(contains('Dupont'), contains('120')));
    final a = await pdf.openPdf(scan.file), b = await pdf.openPdf(out.single.file);
    final x = await pdf.renderPage(a.pages[0], 1), y = await pdf.renderPage(b.pages[0], 1);
    expect(y.getBytes(), x.getBytes());
    await a.dispose();
    await b.dispose();
  });

  testWidgets('facture : texte lu dans un PDF scanné', (tester) async {
    final r = await ai.extractOrRead(scan, 1000, 'fr', dir, (_, [_]) {}, () => false);
    expect(r.text, contains('Total'));
  });

  testWidgets('formulaire, aplatissement, masquage et assemblage', (tester) async {
    final doc = sf.PdfDocument();
    doc.form.fields.add(sf.PdfTextBoxField(doc.pages.add(), 'nom', const Rect.fromLTWH(20, 40, 200, 24)));
    final form = file('form.pdf')..file.writeAsBytesSync(await doc.save());
    doc.dispose();
    final filled = await run('pdf.fill-form', [form], {'flatten': true}, {'form': <int, Object>{0: 'Łucja'}});
    expect(await pdftools.readText(filled.single.file), contains('Łucja'));
    final photo = file('a.jpg')..file.writeAsBytesSync(img.encodeJpg(img.Image(width: 400, height: 300)..clear(img.ColorRgb8(200, 30, 30))));
    final hidden = await run('image.redact', [photo], {'effect': 'black'}, {'zones': [const Rect.fromLTWH(0, 0, .5, 1)]});
    expect(img.decodeImage(hidden.single.file.readAsBytesSync())!.getPixel(50, 150).r, lessThan(20));
    final two = await run('image.combine', [photo, photo], {'layout': 'before-after', 'gap': 10, 'to': 'jpg'});
    expect(img.decodeImage(two.single.file.readAsBytesSync())!.width, 810);
  });
}
