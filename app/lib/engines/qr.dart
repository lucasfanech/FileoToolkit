import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:qr/qr.dart' as q;
import 'package:qr_flutter/qr_flutter.dart';
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;

import 'types.dart';

/// QR codes : contenu normalisé (même format que le site), export PNG/SVG/PDF, lecture ML Kit.

String _esc(String s) => s.replaceAllMapped(RegExp(r'([\;,:"])'), (m) => '\\${m[1]}');
String _ical(String d) {
  final s = d.replaceAll(RegExp('[-:]'), '').replaceAll(RegExp(r'\.\d+'), '');
  return (s.length > 15 ? s.substring(0, 15) : s) + (d.length > 10 ? '00' : '');
}

String qrPayload(String type, Map<String, String> f) {
  String g(String k) => f[k]?.trim() ?? '';
  switch (type) {
    case 'url':
      final u = g('url');
      return u.isNotEmpty && !RegExp(r'^[a-z][a-z0-9+.-]*:', caseSensitive: false).hasMatch(u) ? 'https://$u' : u;
    case 'wifi':
      final sec = g('security').isEmpty ? 'WPA' : g('security');
      return 'WIFI:T:$sec;S:${_esc(g('ssid'))};${sec == 'nopass' ? '' : 'P:${_esc(g('password'))};'}${g('hidden') == 'true' ? 'H:true;' : ''};';
    case 'vcard':
      return [
        'BEGIN:VCARD', 'VERSION:3.0', 'N:${g('lastName')};${g('firstName')}',
        'FN:${[g('firstName'), g('lastName')].where((s) => s.isNotEmpty).join(' ')}',
        if (g('company').isNotEmpty) 'ORG:${g('company')}', if (g('phone').isNotEmpty) 'TEL:${g('phone')}',
        if (g('email').isNotEmpty) 'EMAIL:${g('email')}', if (g('website').isNotEmpty) 'URL:${g('website')}', 'END:VCARD',
      ].join('\n');
    case 'email':
      return 'mailto:${g('email')}?subject=${Uri.encodeComponent(g('subject'))}&body=${Uri.encodeComponent(g('message'))}';
    case 'sms':
      return 'SMSTO:${g('phone')}:${g('message')}';
    case 'phone':
      return 'tel:${g('phone').replaceAll(RegExp(r'\s'), '')}';
    case 'geo':
      return 'geo:${g('lat').isEmpty ? '0' : g('lat')},${g('lng').isEmpty ? '0' : g('lng')}';
    case 'event':
      return [
        'BEGIN:VEVENT', 'SUMMARY:${g('title')}', if (g('location').isNotEmpty) 'LOCATION:${g('location')}',
        if (g('start').isNotEmpty) 'DTSTART:${_ical(g('start'))}', if (g('end').isNotEmpty) 'DTEND:${_ical(g('end'))}', 'END:VEVENT',
      ].join('\n');
    default:
      return f['text'] ?? '';
  }
}

class QrStyle {
  const QrStyle({this.color = const Color(0xFF161B26), this.background = const Color(0xFFFFFFFF), this.dots = 'square', this.logo});
  final Color color;
  final Color background;
  final String dots;
  final ui.Image? logo;
}

QrPainter qrPainter(String data, QrStyle s) => QrPainter(
      data: data.isEmpty ? ' ' : data,
      version: QrVersions.auto,
      errorCorrectionLevel: s.logo != null ? QrErrorCorrectLevel.H : QrErrorCorrectLevel.M,
      gapless: s.dots == 'square',
      embeddedImage: s.logo,
      embeddedImageStyle: s.logo == null ? null : const QrEmbeddedImageStyle(size: Size(0, 0)),
      eyeStyle: QrEyeStyle(eyeShape: s.dots == 'square' ? QrEyeShape.square : QrEyeShape.circle, color: s.color),
      dataModuleStyle: QrDataModuleStyle(
        dataModuleShape: s.dots == 'square' ? QrDataModuleShape.square : QrDataModuleShape.circle,
        color: s.color,
      ),
    );

/// PNG carré avec marge et fond.
Future<Uint8List> qrPng(String data, QrStyle s, {double size = 1200}) async {
  final margin = size / 12;
  final inner = size - 2 * margin;
  final rec = ui.PictureRecorder();
  final c = Canvas(rec);
  c.drawRect(Rect.fromLTWH(0, 0, size, size), Paint()..color = s.background);
  c.translate(margin, margin);
  final p = QrPainter.withQr(
    qr: q.QrCode.fromData(data: data.isEmpty ? ' ' : data, errorCorrectLevel: s.logo != null ? q.QrErrorCorrectLevel.H : q.QrErrorCorrectLevel.M),
    gapless: s.dots == 'square',
    embeddedImage: s.logo,
    embeddedImageStyle: s.logo == null ? null : QrEmbeddedImageStyle(size: Size(inner * 0.24, inner * 0.24)),
    eyeStyle: QrEyeStyle(eyeShape: s.dots == 'square' ? QrEyeShape.square : QrEyeShape.circle, color: s.color),
    dataModuleStyle: QrDataModuleStyle(dataModuleShape: s.dots == 'square' ? QrDataModuleShape.square : QrDataModuleShape.circle, color: s.color),
  );
  p.paint(c, Size(inner, inner));
  final im = await rec.endRecording().toImage(size.toInt(), size.toInt());
  final bd = await im.toByteData(format: ui.ImageByteFormat.png);
  return bd!.buffer.asUint8List();
}

String _hex(Color c) => '#${(c.toARGB32() & 0xffffff).toRadixString(16).padLeft(6, '0')}';

String qrSvg(String data, QrStyle s) {
  final code = q.QrCode.fromData(data: data.isEmpty ? ' ' : data, errorCorrectLevel: q.QrErrorCorrectLevel.M);
  final im = q.QrImage(code);
  final n = im.moduleCount;
  const m = 4;
  final b = StringBuffer()
    ..write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges">')
    ..write('<rect width="100%" height="100%" fill="${_hex(s.background)}"/>');
  for (var r = 0; r < n; r++) {
    for (var col = 0; col < n; col++) {
      if (!im.isDark(r, col)) continue;
      if (s.dots == 'square') {
        b.write('<rect x="${col + m}" y="${r + m}" width="1" height="1" fill="${_hex(s.color)}"/>');
      } else {
        b.write('<circle cx="${col + m + .5}" cy="${r + m + .5}" r=".45" fill="${_hex(s.color)}"/>');
      }
    }
  }
  b.write('</svg>');
  return b.toString();
}

Future<OutFile> exportQr(String data, QrStyle s, String format, Directory dir) async {
  final name = 'qr-code.$format';
  final f = File('${dir.path}/$name');
  switch (format) {
    case 'svg':
      await f.writeAsString(qrSvg(data, s));
    case 'pdf':
      final png = await qrPng(data, s);
      final doc = sf.PdfDocument();
      final page = doc.pages.add();
      final size = page.getClientSize();
      const w = 340.0;
      page.graphics.drawImage(sf.PdfBitmap(png), Rect.fromLTWH((size.width - w) / 2, (size.height - w) / 3, w, w));
      await f.writeAsBytes(await doc.save());
      doc.dispose();
    default:
      await f.writeAsBytes(await qrPng(data, s));
  }
  return OutFile(f, name, mimeOf(name));
}

/// Lecture d'un QR code dans une image (ML Kit sur l'appareil).
Future<String?> scanImage(String path) async {
  final c = MobileScannerController(autoStart: false);
  try {
    final r = await c.analyzeImage(path, formats: const [BarcodeFormat.qrCode]);
    return r?.barcodes.firstOrNull?.rawValue;
  } finally {
    await c.dispose();
  }
}
