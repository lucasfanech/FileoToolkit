import 'dart:io';

import 'package:flutter/services.dart';

import '../core/sniff.dart';
import 'ai.dart' as ai;
import 'archive.dart' as archive;
import 'image.dart' as image;
import 'media.dart' as media;
import 'pdf.dart' as pdf;
import 'pdftools.dart' as pdftools;
import 'types.dart';

/// Aiguillage outil → moteur local. [labels] : textes traduits utiles aux moteurs (« Page {n} », « Avant »)
/// et langue de l'interface (`lang`, pour l'OCR).
class LocalRun {
  LocalRun({required this.toolId, required this.files, required this.options, required this.dir, this.extra = const {}, this.labels = const {}});
  final String toolId;
  final List<InFile> files;
  final Map<String, Object?> options;
  final Directory dir;
  final Extra extra;
  final Map<String, String> labels;
}

final _fonts = <String, Uint8List>{};
Future<Uint8List> _font(String name) async => _fonts[name] ??= (await rootBundle.load('assets/fonts/$name-Regular.ttf')).buffer.asUint8List();

Future<List<OutFile>> runLocal(LocalRun r, Progress p, bool Function() cancelled) async {
  final o = r.options;
  final files = r.files;
  if (files.isEmpty && r.toolId != 'qr.generate') throw ToolError('noFiles');
  final first = files.isEmpty ? null : files.first;
  final base = first == null ? 'fileo' : baseName(first.name);
  final dir = r.dir;
  File out(String name) => File('${dir.path}/$name');
  OutFile pdfOut(File f) => OutFile(f, f.uri.pathSegments.last, 'application/pdf');

  switch (r.toolId) {
    case 'pdf.merge':
      return [pdfOut(await pdf.merge([for (final f in files) f.file], out('${base}_merged.pdf'), p))];
    case 'pdf.split':
      return [for (final f in await pdf.split(first!.file, dir, base, o, p)) pdfOut(f)];
    case 'pdf.pages':
      final sel = (r.extra['pages'] as List?)?.cast<int>() ?? const [];
      if (sel.isEmpty) throw ToolError('invalidRanges');
      final del = o['action'] == 'delete';
      return [pdfOut(await pdf.keepPages(first!.file, sel, del, out('${base}_${del ? 'edited' : 'extract'}.pdf')))];
    case 'pdf.organize':
      final order = (r.extra['order'] as List?)?.cast<({int index, int rotate})>() ?? const [];
      if (order.isEmpty) throw ToolError('invalidRanges');
      return [pdfOut(await pdf.organize(first!.file, order, out('${base}_organized.pdf')))];
    case 'pdf.compress':
      const order = ['low', 'recommended', 'extreme'];
      var i = order.indexOf('${o['level']}').clamp(0, 2);
      final target = out('${base}_compressed.pdf');
      await pdf.compress(first!.file, order[i], target, p);
      while (r.extra['target2mb'] == true && await target.length() > 2 * 1024 * 1024 && i < 2) {
        await pdf.compress(first.file, order[++i], target, p);
      }
      return [pdfOut(target)];
    case 'pdf.to-images':
      final imgs = await pdf.toImages(first!.file, dir, base, o, p);
      return [for (final f in imgs) OutFile(f, f.uri.pathSegments.last, mimeOf(f.path))];
    case 'pdf.from-images':
      final jpgs = <({Uint8List jpg, int w, int h})>[];
      for (var i = 0; i < files.length; i++) {
        jpgs.add(await image.asJpeg(files[i]));
        p((i + 1) / files.length * 0.7);
      }
      return [pdfOut(await pdf.fromImages(jpgs, o, out('$base.pdf'), (x, [_]) => p(0.7 + x * 0.3)))];
    case 'pdf.protect':
      return [pdfOut(await pdf.protect(first!.file, '${o['password'] ?? ''}', out('${base}_protected.pdf')))];
    case 'pdf.unlock':
      return [pdfOut(await pdf.unlock(first!.file, '${o['password'] ?? ''}', out('${base}_unlocked.pdf')))];
    case 'pdf.watermark':
      final target = out('${base}_watermark.pdf');
      if (o['kind'] != 'image') return [pdfOut(await pdf.watermark(first!.file, o, target))];
      final logo = r.extra['logo'] as ({Uint8List png, double aspect})?;
      if (logo == null) throw ToolError('no_image');
      return [pdfOut(await pdf.watermarkImage(first!.file, logo.png, logo.aspect, o, target))];
    case 'pdf.page-numbers':
      return [pdfOut(await pdf.pageNumbers(first!.file, o, r.labels['page'] ?? 'Page {n}', out('${base}_numbered.pdf')))];
    case 'pdf.sign':
      final png = r.extra['signature'] as Uint8List?;
      final place = r.extra['place'] as ({int page, double x, double y, double w, double aspect})?;
      final initials = r.extra['initials'] as pdf.Initials?;
      if ((png == null && initials == null) || place == null) throw ToolError('noSignature');
      return [pdfOut(await pdf.sign(first!.file, png, place, r.extra['date'] as String?, out('${base}_signed.pdf'), initials: initials))];
    case 'pdf.to-text':
      return _each(files, dir, p, cancelled, (f, d) async => ai.writeText(d, '${baseName(f.name)}.txt', (await ai.extractText(f, null)).text));
    case 'pdf.flatten':
      return _each(files, dir, p, cancelled, (f, d) async => pdfOut(await pdftools.flatten(f.file, File('${d.path}/${baseName(f.name)}_flat.pdf'))));
    case 'pdf.metadata':
      return [pdfOut(await pdftools.writeMeta(first!.file, o, out('${base}_${o['action'] == 'erase' ? 'clean' : 'edited'}.pdf')))];
    case 'pdf.fill-form':
      final values = (r.extra['form'] as Map?)?.cast<int, Object>() ?? const <int, Object>{};
      return [pdfOut(await pdftools.fillForm(first!.file, values, o['flatten'] == true, out('${base}_filled.pdf'), await _font('Inter')))];
    case 'pdf.annotate':
      final marks = (r.extra['marks'] as List?)?.cast<pdftools.Mark>() ?? const [];
      return [pdfOut(await pdftools.annotate(first!.file, marks, out('${base}_annotated.pdf')))];
    case 'pdf.ocr':
      final target = out('${base}_ocr.pdf');
      await pdftools.ocrPdf(first!.file, r.labels['lang'] ?? 'en', dir, p, cancelled,
          out: target, devanagari: await _font('NotoSansDevanagari'), inter: await _font('Inter'));
      return [pdfOut(target)];
    case 'image.convert':
      if (o['to'] == 'pdf') {
        final jpgs = [for (final f in files) await image.asJpeg(f)];
        return [pdfOut(await pdf.fromImages(jpgs, {'pageSize': 'fit', 'orientation': 'auto', 'margin': 'none'}, out('$base.pdf'), p))];
      }
      return _each(files, dir, p, cancelled, (f, d) => image.convert(f, d, baseName(f.name), o));
    case 'image.compress':
      return _each(files, dir, p, cancelled, (f, d) => image.compress(f, d, baseName(f.name), o));
    case 'image.resize':
      return _each(files, dir, p, cancelled, (f, d) => image.resize(f, d, baseName(f.name), o));
    case 'image.crop-rotate':
      final crop = (r.extra['crop'] as Map?)?.cast<String, double>();
      return _each(files, dir, p, cancelled, (f, d) => image.cropRotate(f, d, baseName(f.name), o, crop: files.length == 1 ? crop : null));
    case 'image.strip-exif':
      return _each(files, dir, p, cancelled, (f, d) => image.stripExif(f, d, baseName(f.name)));
    case 'image.redact':
      final zones = (r.extra['zones'] as List?)?.cast<Rect>() ?? const [];
      if (zones.isEmpty) throw ToolError('no_zone');
      return [await image.redact(first!, dir, base, zones, o)];
    case 'image.combine':
      return [await image.combine(files, dir, base, o, [r.labels['before'] ?? 'Before', r.labels['after'] ?? 'After'], p, cancelled)];
    case 'image.form-photo':
      return [await image.formPhoto(first!, dir, base, o)];
    case 'video.compress' || 'video.convert' || 'video.trim' || 'video.extract-audio' || 'video.to-gif' || 'video.mute' ||
          'video.rotate' || 'video.speed' || 'video.crop' || 'audio.normalize' || 'audio.speed' || 'audio.convert' || 'audio.compress' || 'audio.trim':
      return media.runMedia(r.toolId, files, o, dir, (f) => baseName(f.name), p, cancelled);
    case 'video.merge':
      return [await media.mergeVideos(files, dir, base, p, cancelled)];
    case 'audio.merge':
      return [await media.mergeAudio(files, '${o['to'] ?? 'mp3'}', dir, base, p, cancelled)];
    case 'archive.zip':
      return [await archive.zip(files, dir, files.length == 1 ? '$base.zip' : 'fileo.zip', '${o['level'] ?? 'normal'}', '${o['password'] ?? ''}')];
    case 'archive.extract':
      return archive.extract(first!, dir, base, '${o['password'] ?? ''}');
    case 'ai.ocr':
      return [await ai.ocr(files, dir, base, r.labels['lang'] ?? 'en', p, cancelled)];
  }
  throw ToolError('unsupported');
}

Future<List<OutFile>> _each(List<InFile> files, Directory dir, Progress p, bool Function() cancelled,
    Future<OutFile> Function(InFile, Directory) fn) async {
  final out = <OutFile>[];
  final used = <String>{};
  for (var i = 0; i < files.length; i++) {
    if (cancelled()) throw ToolError('cancelled');
    // Un sous-dossier par fichier : deux entrées de même nom ne s'écrasent pas.
    final d = files.length == 1 ? dir : (Directory('${dir.path}/${i + 1}')..createSync());
    var o = await fn(files[i], d);
    if (!used.add(o.name)) {
      final dot = o.name.lastIndexOf('.');
      o = OutFile(o.file, '${o.name.substring(0, dot)}_${i + 1}${o.name.substring(dot)}', o.mime);
    }
    out.add(o);
    p((i + 1) / files.length, '${i + 1}/${files.length}');
  }
  return out;
}
