import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pdfrx/pdfrx.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/catalog.dart';
import 'core/i18n.dart';
import 'core/state.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await pdfrxFlutterInitialize();
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  final prefs = await SharedPreferences.getInstance();
  final lang = prefs.getString('fileo.lang') ?? pickLang(ui.PlatformDispatcher.instance.locales.map((l) => l.toLanguageTag()));
  final results = await Future.wait([Catalog.load(), Strings.load(lang)]);
  runApp(ProviderScope(
    overrides: [
      prefsProvider.overrideWithValue(prefs),
      catalogProvider.overrideWithValue(results[0] as Catalog),
      initialStringsProvider.overrideWithValue(results[1] as Strings),
    ],
    child: const FileoApp(),
  ));
}
