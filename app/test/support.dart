import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pdfrx/pdfrx.dart';

/// PDFium pour la machine de test : chemin de la bibliothèque dans `FILEO_PDFIUM`
/// (par exemple celle du paquet Python pypdfium2). Sans elle, les essais qui en dépendent sont sautés.
bool initPdfium() {
  final path = Platform.environment['FILEO_PDFIUM'];
  if (path == null) return false;
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('plugins.flutter.io/path_provider'), (_) async => Directory.systemTemp.path);
  Pdfrx.pdfiumModulePath = path;
  setUpAll(pdfrxFlutterInitialize);
  return true;
}

/// Polices de l'app : sans elles, le texte des essais est rendu en carrés plus larges que nature.
Future<void> loadFonts() async {
  for (final family in const ['Inter', 'PlusJakartaSans']) {
    final loader = FontLoader(family);
    for (final f in Directory('assets/fonts').listSync().whereType<File>().where((f) => f.path.contains('$family-') && f.path.endsWith('.ttf'))) {
      loader.addFont(Future.value(ByteData.sublistView(f.readAsBytesSync())));
    }
    await loader.load();
  }
}
