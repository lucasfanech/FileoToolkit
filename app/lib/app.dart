// ignore_for_file: deprecated_member_use
import 'dart:async';

import 'package:dynamic_color/dynamic_color.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:receive_sharing_intent/receive_sharing_intent.dart';

import 'core/history.dart';
import 'core/i18n.dart';
import 'core/services.dart';
import 'core/state.dart';
import 'engines/types.dart';
import 'features/catalog_screen.dart';
import 'features/file_screen.dart';
import 'features/history_screen.dart';
import 'features/home_screen.dart';
import 'features/job_screen.dart';
import 'features/premium_screen.dart';
import 'features/settings_screen.dart';
import 'features/tool_screen.dart';
import 'ui/theme.dart';
import 'ui/widgets.dart';

final rootKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) => GoRouter(
      navigatorKey: rootKey,
      initialLocation: '/',
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, shell) => HomeShell(shell: shell),
          branches: [
            StatefulShellBranch(routes: [GoRoute(path: '/', builder: (_, _) => const HomeScreen())]),
            StatefulShellBranch(routes: [
              GoRoute(path: '/tools', builder: (_, s) => CatalogScreen(family: s.uri.queryParameters['family'], focus: s.uri.queryParameters['focus'] == '1')),
            ]),
            StatefulShellBranch(routes: [GoRoute(path: '/history', builder: (_, _) => const HistoryScreen())]),
            StatefulShellBranch(routes: [GoRoute(path: '/settings', builder: (_, _) => const SettingsScreen())]),
          ],
        ),
        GoRoute(path: '/file', parentNavigatorKey: rootKey, builder: (_, s) => FileScreen(files: s.extra as List<InFile>? ?? const [])),
        GoRoute(
          path: '/tool/:id',
          parentNavigatorKey: rootKey,
          builder: (_, s) => ToolScreen(toolId: s.pathParameters['id']!, initial: s.extra as List<InFile>? ?? const []),
        ),
        GoRoute(path: '/job', parentNavigatorKey: rootKey, builder: (_, s) => JobScreen(request: s.extra as JobRequest)),
        GoRoute(path: '/result', parentNavigatorKey: rootKey, builder: (_, s) => JobScreen.fromHistory(entry: s.extra as HistoryEntry)),
        GoRoute(path: '/premium', parentNavigatorKey: rootKey, builder: (_, _) => const PremiumScreen()),
      ],
    ));

class FileoApp extends ConsumerStatefulWidget {
  const FileoApp({super.key});
  @override
  ConsumerState<FileoApp> createState() => _FileoAppState();
}

class _FileoAppState extends ConsumerState<FileoApp> {
  StreamSubscription<List<SharedMediaFile>>? _share;

  @override
  void initState() {
    super.initState();
    // Fichiers reçus via « Partager » ou « Ouvrir avec ».
    _share = ReceiveSharingIntent.instance.getMediaStream().listen(_received, onError: (_) {});
    ReceiveSharingIntent.instance.getInitialMedia().then((files) {
      _received(files);
      ReceiveSharingIntent.instance.reset();
    }, onError: (_) {
      ReceiveSharingIntent.instance.reset();
    });
    // Consentement publicitaire (RGPD) puis SDK AdMob, sans bloquer le démarrage.
    WidgetsBinding.instance.addPostFrameCallback((_) => Ads.instance.init());
  }

  Future<void> _received(List<SharedMediaFile> files) async {
    final paths = files.where((f) => f.type != SharedMediaType.text && f.type != SharedMediaType.url).map((f) => f.path).toList();
    if (paths.isEmpty) return;
    final ins = [for (final p in paths) await inFileFrom(p)];
    ref.read(routerProvider).push('/file', extra: ins);
  }

  @override
  void dispose() {
    _share?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(settingsProvider);
    final router = ref.watch(routerProvider);
    final lang = langOf(s.lang);
    return DynamicColorBuilder(builder: (light, dark) {
      final useDyn = s.dynamicColor && light != null && dark != null;
      final pl = useDyn ? Palette.light.withDynamic(light) : Palette.light;
      final pd = useDyn ? Palette.dark.withDynamic(dark) : Palette.dark;
      return MaterialApp.router(
        title: s.strings('app.name'),
        debugShowCheckedModeBanner: false,
        theme: buildTheme(pl, Brightness.light),
        darkTheme: buildTheme(pd, Brightness.dark),
        themeMode: s.themeMode,
        locale: Locale(lang.code),
        supportedLocales: [for (final l in langs) Locale(l.code)],
        localizationsDelegates: const [GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
        routerConfig: router,
      );
    });
  }
}

class HomeShell extends ConsumerWidget {
  const HomeShell({super.key, required this.shell});
  final StatefulNavigationShell shell;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tProvider);
    return Scaffold(
      body: shell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: shell.currentIndex,
        onDestinationSelected: (i) => shell.goBranch(i, initialLocation: i == shell.currentIndex),
        destinations: [
          NavigationDestination(icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home_rounded), label: t('nav.home')),
          NavigationDestination(icon: const Icon(Icons.grid_view_outlined), selectedIcon: const Icon(Icons.grid_view_rounded), label: t('nav.tools')),
          NavigationDestination(icon: const Icon(Icons.history_rounded), selectedIcon: const Icon(Icons.history_rounded), label: t('nav.history')),
          NavigationDestination(icon: const Icon(Icons.settings_outlined), selectedIcon: const Icon(Icons.settings_rounded), label: t('nav.settings')),
        ],
      ),
    );
  }
}
