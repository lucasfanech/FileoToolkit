import 'dart:io';
import 'dart:typed_data';
import 'dart:ui';

import 'package:fileo/core/catalog.dart';
import 'package:fileo/core/sniff.dart';
import 'package:fileo/engines/archive.dart' as archive;
import 'package:fileo/engines/image.dart';
import 'package:fileo/engines/media.dart';
import 'package:fileo/engines/types.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;

void main() {
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('fileo_test'));
  tearDown(() => dir.deleteSync(recursive: true));

  InFile file(String name, List<int> bytes, [String? mime]) {
    final f = File('${dir.path}/$name')..writeAsBytesSync(bytes);
    return InFile(f, name, mime ?? mimeOf(name), name.split('.').last);
  }

  /// Damier d'un pixel : le détail le plus fin possible, qu'un masquage doit faire disparaître.
  img.Image checker(int w, int h) {
    final im = img.Image(width: w, height: h);
    for (final p in im) {
      final v = (p.x + p.y).isEven ? 255 : 0;
      p.setRgb(v, v, v);
    }
    return im;
  }

  group('masquer une zone', () {
    for (final effect in ['pixelate', 'blur', 'black']) {
      test(effect, () {
        final src = checker(200, 100);
        final out = redactImage(src, [const Rect.fromLTWH(.25, .2, .5, .6)], effect, 10);
        // Dehors, rien ne change ; dedans, le damier n'existe plus.
        expect(out.getPixel(10, 10).r, src.getPixel(10, 10).r);
        expect(out.getPixel(160, 90).r, src.getPixel(160, 90).r);
        for (var x = 52; x < 148; x++) {
          final v = out.getPixel(x, 50).r;
          expect(v, effect == 'black' ? 0 : inInclusiveRange(90, 165), reason: 'x=$x');
        }
      });
    }
    test('zone qui dépasse de l’image', () {
      final out = redactImage(checker(40, 40), [const Rect.fromLTWH(-.1, .9, 2, .5)], 'black', 60);
      expect((out.width, out.height, out.getPixel(0, 39).r, out.getPixel(1, 0).r), (40, 40, 0, 0));
    });
  });

  group('combiner des images', () {
    const a = Size(200, 100), b = Size(100, 100);
    test('empiler : même largeur, espacement entre les deux', () {
      final l = combineLayout([a, b], 'vertical', 2, 10);
      expect((l.width, l.height), (200, 310));
      expect(l.cells[1], const Rect.fromLTWH(0, 110, 200, 200));
    });
    test('côte à côte : même hauteur', () {
      final l = combineLayout([a, b], 'horizontal', 2, 10);
      expect((l.width, l.height), (310, 100));
      expect(l.cells[1], const Rect.fromLTWH(210, 0, 100, 100));
    });
    test('grille incomplète', () {
      final l = combineLayout([b, b, b], 'grid', 2, 4);
      expect((l.width, l.height), (204, 204));
      expect(l.cells[2], const Rect.fromLTWH(0, 104, 100, 100));
    });
    test('fichier produit : dimensions, fond visible sous la transparence', () async {
      final clear = img.Image(width: 20, height: 20, numChannels: 4);
      final red = img.Image(width: 20, height: 20)..clear(img.ColorRgb8(255, 0, 0));
      final out = await combine([file('a.png', img.encodePng(clear)), file('b.png', img.encodePng(red))], dir, 'x',
          {'layout': 'vertical', 'gap': 4, 'background': 'black', 'to': 'png'}, const ['Avant', 'Après'], (_, [_]) {}, () => false);
      final im = img.decodePng(out.file.readAsBytesSync())!;
      expect((out.name, im.width, im.height), ('x_combined.png', 20, 44));
      expect((im.getPixel(10, 10).r, im.getPixel(10, 22).r), (0, 0));
      expect(im.getPixel(10, 30).r, greaterThan(250));
    });
  });

  group('vidéo et son', () {
    test('vitesse au-delà des limites d’atempo', () {
      expect(tempo(4), 'atempo=2.0,atempo=2.0');
      expect(tempo(.25), 'atempo=0.5,atempo=0.5');
      expect(tempo(1.5), 'atempo=1.5');
    });
    test('rotation et recadrage', () {
      expect(rotateFilter('90', 'none'), startsWith('transpose=1,scale='));
      expect(rotateFilter('0', 'vertical'), startsWith('vflip,scale='));
      expect(cropFilter('9:16', 25), contains("'(iw-ow)*0.25'"));
    });
    test('rotation enregistrée par le téléphone', () {
      expect(isTurned({'side_data_list': [{'rotation': -90}]}), isTrue);
      expect(isTurned({'tags': {'rotate': '180'}}), isFalse);
      expect(isTurned(null), isFalse);
    });
    test('fusion : format de la première vidéo, silence pour un clip muet', () {
      final g = mergeGraph([
        (duration: 3, audio: true, subtitles: false, width: 3840, height: 2160),
        (duration: 2, audio: false, subtitles: false, width: 720, height: 1281),
      ]);
      expect((g.width, g.height), (1920, 1080));
      expect(g.graph, contains('anullsrc=r=44100:cl=stereo,atrim=0:2'));
      expect(g.graph, endsWith('[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]'));
    });
  });

  test('ZIP protégé : ouvert avec le bon mot de passe seulement', () async {
    final z = await archive.zip([file('note.txt', 'bonjour'.codeUnits)], dir, 'n.zip', 'normal', 'secret');
    final f = InFile(z.file, 'n.zip', 'application/zip', 'zip');
    expect((await archive.extract(f, dir, 'ok', 'secret')).single.file.readAsStringSync(), 'bonjour');
    await expectLater(archive.extract(f, dir, 'sans', null), throwsA(isA<ToolError>().having((e) => e.code, 'code', 'needPassword')));
    await expectLater(archive.extract(f, dir, 'faux', 'autre'), throwsA(isA<ToolError>().having((e) => e.code, 'code', 'wrongPassword')));
  });

  test('type réel des photos RAW et des sous-titres', () {
    final tiff = Uint8List.fromList([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0]);
    expect(sniffBytes(tiff, 'a.NEF')!.ext, 'nef');
    expect(sniffBytes(tiff, 'a.tif')!.ext, 'tiff');
    expect(sniffBytes(Uint8List.fromList([...tiff.take(8), 0x43, 0x52, 2, 0]), 'a')!.ext, 'cr2');
    expect(sniffBytes(Uint8List.fromList('....ftypcrx '.codeUnits))!.ext, 'cr3');
    expect(sniffBytes(Uint8List.fromList('1\n00:00'.codeUnits), 'a.srt')!.mime, 'application/x-subrip');
  });

  test('formats proposés pour un document', () {
    expect(documentTargets(mimeOf('a.docx')), ['odt']);
    expect(documentTargets('application/vnd.ms-excel'), ['xlsx', 'ods', 'csv']);
    expect(documentTargets('image/png'), isEmpty);
  });
}
