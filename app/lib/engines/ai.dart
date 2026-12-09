import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:archive/archive.dart';
import 'package:flutter_image_compress/flutter_image_compress.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:syncfusion_flutter_pdf/pdf.dart' as sf;

import 'media.dart' as media;
import 'types.dart';

/// Outils IA, partie sur l'appareil.
/// - OCR : ML Kit (modèles embarqués), entièrement local et gratuit.
/// - Résumé, traduction : extraction du texte ici ; seul le texte part vers l'API (POST /v1/ai/run).
/// - Transcription : son réencodé ici en MP3 mono 16 kHz, 10 minutes au plus.

/// Plafonds alignés sur l'API (backend/api/src/lib/ai.ts).
const summaryMaxChars = 60000;
const translateMaxChars = 30000;
const audioMaxSeconds = 600;

/* ---------- OCR ---------- */

/// Écriture ML Kit selon la langue de l'interface. Chaque modèle non latin lit aussi l'alphabet latin.
/// Pas de modèle ML Kit pour l'arabe, l'ourdou ni le bengali : repli sur le latin.
TextRecognitionScript scriptFor(String lang) => switch (lang) {
      'zh' => TextRecognitionScript.chinese,
      'ja' => TextRecognitionScript.japanese,
      'hi' => TextRecognitionScript.devanagiri,
      _ => TextRecognitionScript.latin,
    };

String tidy(String s) => s.replaceAll(RegExp(r'[ \t]+\n'), '\n').replaceAll(RegExp(r'\n{3,}'), '\n\n').trim();

Future<OutFile> ocr(List<InFile> files, Directory dir, String base, String lang, Progress p, bool Function() cancelled) async {
  final recognizer = TextRecognizer(script: scriptFor(lang));
  final parts = <(String, String)>[];
  try {
    for (var i = 0; i < files.length; i++) {
      if (cancelled()) throw ToolError('cancelled');
      final f = files[i];
      var path = f.file.path;
      File? tmp;
      // HEIC : converti en JPEG par le décodeur Android avant la lecture.
      if (f.ext == 'heic' || f.ext == 'heif') {
        final jpg = await FlutterImageCompress.compressWithFile(path, format: CompressFormat.jpeg, quality: 95, minWidth: 100000, minHeight: 100000);
        if (jpg == null) throw ToolError('unprocessable_file');
        tmp = File('${dir.path}/.ocr_$i.jpg');
        await tmp.writeAsBytes(jpg);
        path = tmp.path;
      }
      try {
        final r = await recognizer.processImage(InputImage.fromFilePath(path));
        parts.add((f.name, tidy(r.text)));
      } on Object {
        throw ToolError('unprocessable_file');
      } finally {
        if (tmp != null && tmp.existsSync()) tmp.deleteSync();
      }
      p((i + 1) / files.length, '${i + 1}/${files.length}');
    }
  } finally {
    await recognizer.close();
  }
  if (parts.every((x) => x.$2.isEmpty)) throw ToolError('ocr_empty');
  final text = parts.length == 1 ? parts.first.$2 : parts.map((x) => '--- ${x.$1} ---\n${x.$2}').join('\n\n');
  return writeText(dir, '$base${parts.length > 1 ? '_all' : ''}.txt', text);
}

/* ---------- Extraction de texte ---------- */

const _docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

String _decodeXml(String s) => s.replaceAllMapped(RegExp(r'&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);'), (m) {
      final e = m[1]!;
      if (e.startsWith('#x')) return String.fromCharCode(int.parse(e.substring(2), radix: 16));
      if (e.startsWith('#')) return String.fromCharCode(int.parse(e.substring(1)));
      return const {'amp': '&', 'lt': '<', 'gt': '>', 'quot': '"', 'apos': "'"}[e]!;
    });

/// Texte d'un word/document.xml : runs `<w:t>`, tabulations, sauts de ligne, fins de paragraphe.
String docxXmlToText(String xml) {
  final out = StringBuffer();
  final re = RegExp(r'<w:t(?:\s[^>]*)?>([^<]*)</w:t>|<w:tab/>|<w:(?:br|cr)\b[^>]*/>|</w:p>');
  for (final m in re.allMatches(xml)) {
    final tag = m[0]!;
    if (m[1] != null) {
      out.write(_decodeXml(m[1]!));
    } else if (tag.startsWith('<w:tab')) {
      out.write('\t');
    } else {
      out.write('\n');
    }
  }
  return out.toString();
}

/// Lecture dans un isolat (null = fichier illisible).
String? _extract(String path, String mime) {
  try {
    final bytes = File(path).readAsBytesSync();
    if (mime == 'application/pdf') {
      final doc = sf.PdfDocument(inputBytes: bytes);
      try {
        return sf.PdfTextExtractor(doc).extractText();
      } finally {
        doc.dispose();
      }
    }
    if (mime == _docxMime) {
      final entry = ZipDecoder().decodeBytes(bytes).findFile('word/document.xml');
      final xml = entry?.readBytes();
      if (xml == null) return null;
      return docxXmlToText(utf8.decode(xml, allowMalformed: true));
    }
    return utf8.decode(bytes, allowMalformed: true).replaceFirst('﻿', '');
  } on Object {
    return null;
  }
}

/// Texte d'un PDF, DOCX, TXT ou MD, coupé à [max] caractères.
Future<({String text, bool truncated})> extractText(InFile f, int max) async {
  final path = f.file.path;
  final mime = f.mime ?? mimeOf(f.name);
  var raw = await Isolate.run(() => _extract(path, mime));
  // Repli sur le fil principal si Syncfusion refuse de tourner dans un isolat.
  if (raw == null && mime == 'application/pdf') raw = _extract(path, mime);
  if (raw == null) throw ToolError('unprocessable_file');
  final text = tidy(raw.replaceAll('\u0000', ''));
  if (text.isEmpty) throw ToolError('no_text');
  return text.length > max ? (text: text.substring(0, max), truncated: true) : (text: text, truncated: false);
}

/* ---------- Son pour la transcription ---------- */

/// MP3 de la parole, en base64 pour l'API. Le fichier temporaire est effacé aussitôt.
Future<String> speechBase64(InFile f, Directory dir, Progress p, bool Function() cancelled) async {
  final tmp = File('${dir.path}/.speech.mp3');
  try {
    await media.speechMp3(f, tmp, audioMaxSeconds, p, cancelled);
    final bytes = await tmp.readAsBytes();
    return await Isolate.run(() => base64Encode(bytes));
  } finally {
    if (tmp.existsSync()) tmp.deleteSync();
  }
}

/* ---------- Résultats ---------- */

Future<OutFile> writeText(Directory dir, String name, String text, {String mime = 'text/plain'}) async {
  final f = File('${dir.path}/$name');
  await f.writeAsString(text.endsWith('\n') ? text : '$text\n');
  return OutFile(f, name, mime);
}
