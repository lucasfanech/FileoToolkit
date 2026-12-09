import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_mlkit_document_scanner/google_mlkit_document_scanner.dart';

import '../core/history.dart';
import '../core/state.dart';
import '../ui/widgets.dart';

/// Scanner de documents ML Kit (sur l'appareil) : bords, perspective, filtres, multi-pages → PDF.
Future<void> startScan(BuildContext context, WidgetRef ref) => startScanFromContext(context);

Future<void> startScanFromContext(BuildContext context) async {
  final container = ProviderScope.containerOf(context);
  final t = container.read(tProvider);
  final scanner = DocumentScanner(
    options: DocumentScannerOptions(documentFormats: {DocumentFormat.pdf}, mode: ScannerMode.full, pageLimit: 100, isGalleryImport: true),
  );
  try {
    final r = await scanner.scanDocument();
    final pdf = r.pdf;
    if (pdf == null) return;
    final src = File(pdf.uri.startsWith('file:') ? Uri.parse(pdf.uri).toFilePath() : pdf.uri);
    final id = DateTime.now().millisecondsSinceEpoch.toString();
    final dir = await newJobDir(id);
    final now = DateTime.now();
    final name = 'Scan_${now.year}-${_pad2(now.month)}-${_pad2(now.day)}_${_pad2(now.hour)}${_pad2(now.minute)}.pdf';
    final out = await src.copy('${dir.path}/$name');
    final entry = HistoryEntry(
      id: id, toolId: 'scan.document', inputName: t(pdf.pageCount == 1 ? 'common.pagesOne' : 'common.pages', {'n': pdf.pageCount}),
      outputs: [(path: out.path, name: name, mime: 'application/pdf')], at: now, local: true, sizeAfter: await out.length(),
    );
    container.read(historyProvider.notifier).add(entry);
    container.read(settingsProvider.notifier).used('scan.document');
    if (context.mounted) await context.push('/result', extra: entry);
  } on Object catch (e) {
    if (context.mounted && '$e'.toLowerCase().contains('cancel') == false) toast(context, errorText(t, e));
  } finally {
    await scanner.close();
  }
}

String _pad2(int n) => n.toString().padLeft(2, '0');
