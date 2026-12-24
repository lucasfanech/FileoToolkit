import 'dart:io';

import 'package:fileo/core/catalog.dart';
import 'package:fileo/core/i18n.dart';
import 'package:fileo/core/state.dart';
import 'package:fileo/engines/types.dart';
import 'package:fileo/features/job_screen.dart';
import 'package:fileo/features/panels/page_stage.dart';
import 'package:fileo/features/tool_screen.dart';
import 'package:fileo/ui/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:image/image.dart' as img;
import 'package:shared_preferences/shared_preferences.dart';

import 'pdf_test.dart' show makeForm;
import 'support.dart';

/// Chaque outil s'ouvre avec un fichier, sur un petit téléphone, sans débordement ni texte manquant,
/// en français et en arabe (écriture de droite à gauche).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final hasPdf = initPdfium();
  late Directory dir;
  late Catalog catalog;
  late File pdfFile, png;
  setUpAll(() async {
    await loadFonts();
    dir = Directory.systemTemp.createTempSync('fileo_screens');
    catalog = await Catalog.load();
    pdfFile = await makeForm(dir);
    png = File('${dir.path}/a.png')..writeAsBytesSync(img.encodePng(img.Image(width: 60, height: 40)));
  });
  tearDownAll(() => dir.deleteSync(recursive: true));

  InFile sample(Tool tool, [int i = 0]) {
    final mime = tool.acceptsAll ? 'text/plain' : tool.mimes.first;
    if (mime == 'application/pdf') return InFile(pdfFile, 'contrat.pdf', mime, 'pdf');
    if (mime.startsWith('image/')) return InFile(png, 'photo_$i.png', mime, 'png');
    final f = File('${dir.path}/f$i')..writeAsStringSync('x');
    return InFile(f, 'fichier_$i', mime, 'bin');
  }

  Future<void> open(WidgetTester tester, Tool tool, String lang) async {
    tester.view.physicalSize = const Size(360, 760);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final strings = (await tester.runAsync(() => Strings.load(lang)))!;
    await tester.pumpWidget(ProviderScope(
      overrides: [prefsProvider.overrideWithValue(prefs), catalogProvider.overrideWithValue(catalog), initialStringsProvider.overrideWithValue(strings)],
      child: MaterialApp(
        theme: buildTheme(Palette.light, Brightness.light),
        locale: Locale(lang),
        supportedLocales: [Locale(lang)],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: ToolScreen(toolId: tool.id, initial: [for (var i = 0; i < (tool.mimes.isEmpty ? 0 : tool.maxFiles.clamp(0, 2)); i++) sample(tool, i)]),
      ),
    ));
    // Lecture du fichier et rendu de la page : du vrai temps, puis des images.
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 60)));
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  /// Attend un élément qui dépend d'une lecture en arrière-plan.
  Future<void> waitFor(WidgetTester tester, Finder f) async {
    for (var i = 0; i < 60 && f.evaluate().isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(f, findsOneWidget);
  }

  for (final lang in const ['fr', 'ar']) {
    testWidgets('tous les outils s’affichent ($lang)', (tester) async {
      final raw = RegExp(r'^(tools|opt|optv|annot|redact|form|sign|meta|errors|tool|ai|combine|burn|doc|rewrite|common)\.[\w.-]+$');
      for (final tool in catalog.tools) {
        if (!hasPdf && tool.accepts('application/pdf')) continue;
        await open(tester, tool, lang);
        expect(tester.takeException(), isNull, reason: tool.id);
        final list = find.byType(Scrollable).first;
        await tester.drag(list, const Offset(0, -500));
        await tester.pump();
        expect(tester.takeException(), isNull, reason: '${tool.id}, bas de page');
        for (final e in find.byType(Text).evaluate()) {
          expect((e.widget as Text).data ?? '', isNot(matches(raw)), reason: tool.id);
        }
        await tester.pumpWidget(const SizedBox());
      }
    });
  }

  Finder button() => find.byWidgetPredicate((w) => w is FilledButton);
  bool enabled(WidgetTester tester) => tester.widget<FilledButton>(button().last).onPressed != null;

  testWidgets('annoter : glisser sur la page surligne au lieu de faire défiler', (tester) async {
    await open(tester, catalog.byId('pdf.annotate')!, 'fr');
    await waitFor(tester, find.byType(DrawArea));
    expect(enabled(tester), isFalse);
    final page = tester.getTopLeft(find.byType(DrawArea));
    // La page reste immobile sous le doigt, pendant le tracé comme après.
    final finger = await tester.startGesture(page + const Offset(60, 20));
    for (var i = 0; i < 4; i++) {
      await finger.moveBy(const Offset(20, 15));
      await tester.pump();
      expect(tester.getTopLeft(find.byType(DrawArea)), page);
    }
    await finger.up();
    await tester.pump();
    expect(enabled(tester), isTrue);
    expect(tester.getTopLeft(find.byType(DrawArea)), page);
    await tester.tap(find.text('Retirer'));
    await tester.pump();
    expect(enabled(tester), isFalse);
  }, skip: !hasPdf);

  testWidgets('formulaire : un toucher coche la case, un autre ouvre la saisie', (tester) async {
    await open(tester, catalog.byId('pdf.fill-form')!, 'fr');
    Finder field(String name) => find.byWidgetPredicate((w) => w is Semantics && w.properties.label == name);
    await waitFor(tester, field('accord'));
    await tester.ensureVisible(field('accord'));
    await tester.pump();
    await tester.tap(field('accord'));
    await tester.pump();
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, 120));
    await tester.pump();
    await tester.tap(field('nom'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Zoé');
    await tester.tap(find.byWidgetPredicate((w) => w is FilledButton).last);
    await tester.pumpAndSettle();
    expect(find.text('Zoé'), findsOneWidget);
  }, skip: !hasPdf);

  testWidgets('masquer : une zone tracée puis retirée', (tester) async {
    await open(tester, catalog.byId('image.redact')!, 'fr');
    await waitFor(tester, find.byType(DrawArea));
    await tester.ensureVisible(find.byType(DrawArea));
    await tester.pump();
    final area = tester.getRect(find.byType(DrawArea));
    await tester.dragFrom(area.topLeft + const Offset(40, 40), const Offset(120, 80));
    await tester.pump();
    expect(find.byIcon(Icons.close_rounded), findsNWidgets(2)); // retirer le fichier, retirer la zone
    await tester.tapAt(area.topLeft + const Offset(150, 50));
    await tester.pump();
    expect(find.byIcon(Icons.close_rounded), findsOneWidget);
  });

  testWidgets('serveur : sans connexion acceptée, on revient à l’outil ; l’erreur s’affiche dans la fenêtre', (tester) async {
    const paths = MethodChannel('plugins.flutter.io/path_provider');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(paths, (_) async => dir.path);
    const ads = MethodChannel('plugins.flutter.io/google_mobile_ads/ump');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(ads, (_) async => false);
    addTearDown(() {
      for (final c in [paths, ads]) {
        tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(c, null);
      }
    });
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final strings = (await tester.runAsync(() => Strings.load('fr')))!;
    final tool = catalog.byId('ai.ask')!;
    final router = GoRouter(routes: [
      GoRoute(path: '/', builder: (_, _) => const Scaffold(body: Text('réglages'))),
      GoRoute(path: '/job', builder: (_, _) => JobScreen(request: JobRequest(tool: tool, files: [sample(tool)], options: const {'question': 'Combien ?'}, extra: const {}, server: true))),
    ]);
    await tester.pumpWidget(ProviderScope(
      overrides: [prefsProvider.overrideWithValue(prefs), catalogProvider.overrideWithValue(catalog), initialStringsProvider.overrideWithValue(strings)],
      child: MaterialApp.router(theme: buildTheme(Palette.light, Brightness.light), routerConfig: router),
    ));
    router.push('/job');
    await waitFor(tester, find.text(strings('modal.login.guest')));
    await tester.pump(const Duration(milliseconds: 400));
    // Les essais n'ont pas de réseau : l'erreur doit se lire dans la fenêtre restée ouverte.
    await tester.tap(find.text(strings('modal.login.guest')));
    await waitFor(tester, find.descendant(of: find.byType(BottomSheet), matching: find.byIcon(Icons.error_outline_rounded)));
    await tester.tapAt(const Offset(20, 20));
    await waitFor(tester, find.text('réglages'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(JobScreen), findsNothing);
  });
}
