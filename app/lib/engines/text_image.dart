import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';

/// Texte dessiné par Android puis gardé en PNG transparent : toutes les écritures (arabe, hindi, chinois…)
/// sont possibles, alors que les polices d'un PDF ne couvrent que quelques alphabets.
typedef TextImage = ({Uint8List png, double width, double height});

/// Pixels par point : 288 dpi.
const _k = 4.0;

final _rtl = RegExp('[\u0590-\u08ff]');
TextDirection directionOf(String s) => _rtl.hasMatch(s) ? TextDirection.rtl : TextDirection.ltr;

Future<Uint8List> _png(ui.PictureRecorder rec, double w, double h) async {
  final im = await rec.endRecording().toImage(math.max(1, w.ceil()), math.max(1, h.ceil()));
  final data = await im.toByteData(format: ui.ImageByteFormat.png);
  im.dispose();
  return data!.buffer.asUint8List();
}

/// [size] en points ; dimensions rendues en points.
Future<TextImage> textPng(String text, {required double size, required Color color, bool bold = false}) async {
  final tp = TextPainter(
    text: TextSpan(text: text, style: TextStyle(fontFamily: 'Inter', fontSize: size * _k, height: 1.25, color: color, fontWeight: bold ? FontWeight.w700 : FontWeight.w400)),
    textDirection: directionOf(text),
  )..layout();
  final rec = ui.PictureRecorder();
  tp.paint(Canvas(rec), Offset.zero);
  final w = tp.width, h = tp.height;
  tp.dispose();
  return (png: await _png(rec, w, h), width: w / _k, height: h / _k);
}

/// Tampon encadré, légèrement incliné.
Future<({Uint8List png, double aspect})> stampPng(String text, Color color) async {
  final tp = TextPainter(
    text: TextSpan(text: text.trim().toUpperCase(), style: TextStyle(fontFamily: 'PlusJakartaSans', fontSize: 96, fontWeight: FontWeight.w800, color: color)),
    textDirection: directionOf(text),
  )..layout();
  const angle = -0.06, h = 190.0;
  final w = tp.width + 120;
  final cw = w * math.cos(angle) + h * math.sin(angle).abs() + 8, ch = h * math.cos(angle) + w * math.sin(angle).abs() + 8;
  final rec = ui.PictureRecorder();
  final c = Canvas(rec)
    ..translate(cw / 2, ch / 2)
    ..rotate(angle);
  c.drawRRect(
    RRect.fromRectAndRadius(Rect.fromCenter(center: Offset.zero, width: w - 12, height: h - 12), const Radius.circular(26)),
    Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 12
      ..color = color,
  );
  tp.paint(c, Offset(-tp.width / 2, -tp.height / 2));
  tp.dispose();
  return (png: await _png(rec, cw, ch), aspect: cw.ceil() / ch.ceil());
}

/// Étiquette « Avant » / « Après » : texte blanc sur pastille sombre. [size] en pixels.
Future<Uint8List> badgePng(String text, double size) async {
  final tp = TextPainter(
    text: TextSpan(text: text, style: TextStyle(fontFamily: 'Inter', fontSize: size, fontWeight: FontWeight.w700, color: const Color(0xFFFFFFFF))),
    textDirection: directionOf(text),
  )..layout();
  final w = tp.width + size * 1.2, h = size * 1.7;
  final rec = ui.PictureRecorder();
  final c = Canvas(rec)..drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(0, 0, w, h), Radius.circular(h / 2)), Paint()..color = const Color(0xA6000000));
  tp.paint(c, Offset(size * 0.6, (h - tp.height) / 2));
  tp.dispose();
  return _png(rec, w, h);
}
