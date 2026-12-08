import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'catalog.dart';
import 'i18n.dart';
import 'services.dart';

/// Fournis au démarrage (main.dart).
final prefsProvider = Provider<SharedPreferences>((_) => throw UnimplementedError());
final catalogProvider = Provider<Catalog>((_) => throw UnimplementedError());
final apiProvider = Provider<Api>((ref) => Api(ref.watch(prefsProvider)));

class Settings {
  const Settings({required this.lang, required this.theme, required this.dynamicColor, required this.favorites, required this.recent, required this.strings});
  final String lang;
  /// system, light, dark
  final String theme;
  final bool dynamicColor;
  final List<String> favorites;
  final List<String> recent;
  final Strings strings;

  ThemeMode get themeMode => switch (theme) { 'light' => ThemeMode.light, 'dark' => ThemeMode.dark, _ => ThemeMode.system };

  Settings copyWith({String? lang, String? theme, bool? dynamicColor, List<String>? favorites, List<String>? recent, Strings? strings}) => Settings(
        lang: lang ?? this.lang,
        theme: theme ?? this.theme,
        dynamicColor: dynamicColor ?? this.dynamicColor,
        favorites: favorites ?? this.favorites,
        recent: recent ?? this.recent,
        strings: strings ?? this.strings,
      );
}

/// Textes préchargés au démarrage pour éviter un écran vide.
final initialStringsProvider = Provider<Strings>((_) => throw UnimplementedError());

class SettingsNotifier extends Notifier<Settings> {
  SharedPreferences get _p => ref.read(prefsProvider);

  @override
  Settings build() {
    final p = ref.read(prefsProvider);
    final s = ref.read(initialStringsProvider);
    return Settings(
      lang: s.code,
      theme: p.getString('fileo.theme') ?? 'system',
      dynamicColor: p.getBool('fileo.dynamic') ?? false,
      favorites: p.getStringList('fileo.favorites') ?? const [],
      recent: p.getStringList('fileo.recentTools') ?? const [],
      strings: s,
    );
  }

  Future<void> setLang(String code) async {
    final s = await Strings.load(code);
    await _p.setString('fileo.lang', code);
    state = state.copyWith(lang: code, strings: s);
  }

  void setTheme(String t) {
    _p.setString('fileo.theme', t);
    state = state.copyWith(theme: t);
  }

  void setDynamic(bool v) {
    _p.setBool('fileo.dynamic', v);
    state = state.copyWith(dynamicColor: v);
  }

  void toggleFavorite(String id) {
    final f = [...state.favorites];
    f.contains(id) ? f.remove(id) : f.insert(0, id);
    _p.setStringList('fileo.favorites', f);
    state = state.copyWith(favorites: f);
  }

  void used(String id) {
    final r = [id, ...state.recent.where((x) => x != id)].take(8).toList();
    _p.setStringList('fileo.recentTools', r);
    state = state.copyWith(recent: r);
  }
}

final settingsProvider = NotifierProvider<SettingsNotifier, Settings>(SettingsNotifier.new);

/// Raccourci : `ref.watch(tProvider)('clé')`.
final tProvider = Provider<Strings>((ref) => ref.watch(settingsProvider).strings);

// ---------- Session ----------

class SessionState {
  const SessionState({this.me, this.loading = false});
  final Me? me;
  final bool loading;
}

class SessionNotifier extends Notifier<SessionState> {
  Api get _api => ref.read(apiProvider);

  @override
  SessionState build() {
    if (_api.token != null) Future.microtask(refresh);
    return const SessionState();
  }

  Future<Me?> refresh() async {
    try {
      final me = await _api.me();
      state = SessionState(me: me);
      if (me != null) unawaited(Purchasing.instance.logIn(me.id));
      return me;
    } on ApiError {
      return state.me;
    }
  }

  /// Session invitée créée à la première tâche serveur (pas avant).
  Future<Me> ensure() async {
    if (state.me != null) return state.me!;
    final me = _api.token != null ? await _api.me() : null;
    final m = me ?? await _api.signInGuest();
    if (m == null) throw ApiError('generic', 0);
    state = SessionState(me: m);
    unawaited(Purchasing.instance.logIn(m.id));
    return m;
  }

  Future<Me?> signInGoogle() async {
    state = SessionState(me: state.me, loading: true);
    try {
      final idToken = await GoogleAuth.idToken();
      if (idToken == null) {
        state = SessionState(me: state.me);
        return null;
      }
      final me = await _api.signInGoogle(idToken);
      state = SessionState(me: me);
      if (me != null) unawaited(Purchasing.instance.logIn(me.id));
      return me;
    } catch (_) {
      state = SessionState(me: state.me);
      rethrow;
    }
  }

  Future<void> signOut() async {
    _api.token = null;
    await GoogleAuth.signOut();
    await Purchasing.instance.logOut();
    state = const SessionState();
  }

  Future<void> deleteAccount() async {
    await _api.deleteAccount();
    await GoogleAuth.signOut();
    await Purchasing.instance.logOut();
    state = const SessionState();
  }
}

final sessionProvider = NotifierProvider<SessionNotifier, SessionState>(SessionNotifier.new);
