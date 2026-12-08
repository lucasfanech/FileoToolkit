// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';

/// Design retenu (maquettes Stitch) : Material You expressif, cobalt et corail.
class Palette {
  const Palette({
    required this.bg, required this.surface, required this.surfaceLow, required this.surfaceHigh, required this.primary,
    required this.onPrimary, required this.primaryContainer, required this.onPrimaryContainer, required this.accent,
    required this.accentContainer, required this.onAccentContainer, required this.ink, required this.muted, required this.outline,
    required this.localBg, required this.localInk, required this.serverBg, required this.serverInk, required this.dangerBg, required this.dangerInk,
  });
  final Color bg, surface, surfaceLow, surfaceHigh, primary, onPrimary, primaryContainer, onPrimaryContainer, accent, accentContainer,
      onAccentContainer, ink, muted, outline, localBg, localInk, serverBg, serverInk, dangerBg, dangerInk;

  static const light = Palette(
    bg: Color(0xFFFAF9F6), surface: Color(0xFFFFFFFF), surfaceLow: Color(0xFFF2F3F7), surfaceHigh: Color(0xFFE8EBF4),
    primary: Color(0xFF2558D9), onPrimary: Color(0xFFFFFFFF), primaryContainer: Color(0xFFDCE4FF), onPrimaryContainer: Color(0xFF0B2466),
    accent: Color(0xFFE85D3F), accentContainer: Color(0xFFFFE4DD), onAccentContainer: Color(0xFF6E1E0D),
    ink: Color(0xFF161B26), muted: Color(0xFF555E70), outline: Color(0xFFDCE0EA),
    localBg: Color(0xFFE2F5EA), localInk: Color(0xFF0F5C36), serverBg: Color(0xFFFFF1E0), serverInk: Color(0xFF8A4500),
    dangerBg: Color(0xFFFFE4DD), dangerInk: Color(0xFF8C1D06),
  );
  static const dark = Palette(
    bg: Color(0xFF111318), surface: Color(0xFF1B1F27), surfaceLow: Color(0xFF20242D), surfaceHigh: Color(0xFF2A303C),
    primary: Color(0xFF8FB0FF), onPrimary: Color(0xFF0B2466), primaryContainer: Color(0xFF1F3570), onPrimaryContainer: Color(0xFFDCE4FF),
    accent: Color(0xFFFF8E73), accentContainer: Color(0xFF4A1E12), onAccentContainer: Color(0xFFFFD9CF),
    ink: Color(0xFFF1F3F7), muted: Color(0xFFA3ABBC), outline: Color(0xFF2E3442),
    localBg: Color(0xFF143024), localInk: Color(0xFF6CE0A7), serverBg: Color(0xFF3A2710), serverInk: Color(0xFFFFC07A),
    dangerBg: Color(0xFF4A1E12), dangerInk: Color(0xFFFFB4A3),
  );

  /// Material You : on garde les badges sémantiques, le reste suit le fond d'écran.
  Palette withDynamic(ColorScheme d) => Palette(
        bg: d.surface, surface: d.surfaceContainerLowest, surfaceLow: d.surfaceContainerLow, surfaceHigh: d.surfaceContainerHigh,
        primary: d.primary, onPrimary: d.onPrimary, primaryContainer: d.primaryContainer, onPrimaryContainer: d.onPrimaryContainer,
        accent: d.tertiary, accentContainer: d.tertiaryContainer, onAccentContainer: d.onTertiaryContainer,
        ink: d.onSurface, muted: d.onSurfaceVariant, outline: d.outlineVariant,
        localBg: localBg, localInk: localInk, serverBg: serverBg, serverInk: serverInk, dangerBg: dangerBg, dangerInk: dangerInk,
      );
}

class PaletteExt extends ThemeExtension<PaletteExt> {
  const PaletteExt(this.p);
  final Palette p;
  @override
  PaletteExt copyWith({Palette? p}) => PaletteExt(p ?? this.p);
  @override
  PaletteExt lerp(PaletteExt? other, double t) => t < .5 ? this : (other ?? this);
}

extension PaletteOf on BuildContext {
  Palette get pal => Theme.of(this).extension<PaletteExt>()!.p;
}

const display = 'PlusJakartaSans';
const body = 'Inter';

ThemeData buildTheme(Palette p, Brightness b) {
  final scheme = ColorScheme(
    brightness: b,
    primary: p.primary, onPrimary: p.onPrimary, primaryContainer: p.primaryContainer, onPrimaryContainer: p.onPrimaryContainer,
    secondary: p.primary, onSecondary: p.onPrimary, secondaryContainer: p.primaryContainer, onSecondaryContainer: p.onPrimaryContainer,
    tertiary: p.accent, onTertiary: p.onPrimary, tertiaryContainer: p.accentContainer, onTertiaryContainer: p.onAccentContainer,
    error: p.dangerInk, onError: p.surface, errorContainer: p.dangerBg, onErrorContainer: p.dangerInk,
    surface: p.bg, onSurface: p.ink, onSurfaceVariant: p.muted, outline: p.outline, outlineVariant: p.outline,
    surfaceContainerLowest: p.surface, surfaceContainerLow: p.surfaceLow, surfaceContainer: p.surfaceLow,
    surfaceContainerHigh: p.surfaceHigh, surfaceContainerHighest: p.surfaceHigh,
  );
  TextStyle d(double size, FontWeight w, [double? h]) => TextStyle(fontFamily: display, fontSize: size, fontWeight: w, height: h, color: p.ink);
  TextStyle s(double size, FontWeight w, [double? h]) => TextStyle(fontFamily: body, fontSize: size, fontWeight: w, height: h, color: p.ink);
  final text = TextTheme(
    displaySmall: d(28, FontWeight.w700, 34 / 28),
    headlineMedium: d(24, FontWeight.w700, 30 / 24),
    headlineSmall: d(22, FontWeight.w600, 28 / 22),
    titleLarge: d(18, FontWeight.w600, 24 / 18),
    titleMedium: d(16, FontWeight.w600, 22 / 16),
    titleSmall: s(14, FontWeight.w600, 20 / 14),
    bodyLarge: s(16, FontWeight.w400, 24 / 16),
    bodyMedium: s(14, FontWeight.w400, 20 / 14),
    bodySmall: s(12, FontWeight.w400, 16 / 12).copyWith(color: p.muted),
    labelLarge: s(14, FontWeight.w600, 20 / 14),
    labelMedium: s(12, FontWeight.w600, 16 / 12),
    labelSmall: s(11, FontWeight.w600, 14 / 11),
  );
  final shape16 = RoundedRectangleBorder(borderRadius: BorderRadius.circular(16));
  return ThemeData(
    useMaterial3: true,
    brightness: b,
    colorScheme: scheme,
    scaffoldBackgroundColor: p.bg,
    fontFamily: body,
    textTheme: text,
    extensions: [PaletteExt(p)],
    appBarTheme: AppBarTheme(
      backgroundColor: p.bg, surfaceTintColor: Colors.transparent, elevation: 0, scrolledUnderElevation: 1,
      titleTextStyle: d(20, FontWeight.w600), foregroundColor: p.ink, centerTitle: false,
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: p.surface, indicatorColor: p.primaryContainer, surfaceTintColor: Colors.transparent, height: 72,
      labelTextStyle: WidgetStateProperty.resolveWith((st) => s(12, st.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500)
          .copyWith(color: st.contains(WidgetState.selected) ? p.primary : p.muted)),
      iconTheme: WidgetStateProperty.resolveWith((st) => IconThemeData(color: st.contains(WidgetState.selected) ? p.primary : p.muted)),
    ),
    cardTheme: CardThemeData(color: p.surface, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: p.outline))),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(
      backgroundColor: p.primary, foregroundColor: p.onPrimary, minimumSize: const Size(64, 52), shape: shape16, textStyle: d(16, FontWeight.w600),
    )),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(
      foregroundColor: p.ink, minimumSize: const Size(64, 48), shape: shape16, side: BorderSide(color: p.outline), textStyle: s(14, FontWeight.w600),
    )),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: p.primary, textStyle: s(14, FontWeight.w600))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true, fillColor: p.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: p.outline)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: p.outline)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: p.primary, width: 2)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: p.surface, selectedColor: p.primaryContainer, side: BorderSide(color: p.outline),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)), labelStyle: s(13, FontWeight.w600),
    ),
    bottomSheetTheme: BottomSheetThemeData(backgroundColor: p.surface, surfaceTintColor: Colors.transparent, showDragHandle: true),
    dialogTheme: DialogThemeData(backgroundColor: p.surface, surfaceTintColor: Colors.transparent),
    dividerTheme: DividerThemeData(color: p.outline, space: 1),
    listTileTheme: ListTileThemeData(iconColor: p.muted, titleTextStyle: s(15, FontWeight.w500), subtitleTextStyle: s(12.5, FontWeight.w400).copyWith(color: p.muted)),
    switchTheme: SwitchThemeData(thumbColor: WidgetStateProperty.resolveWith((st) => st.contains(WidgetState.selected) ? p.onPrimary : null)),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}
