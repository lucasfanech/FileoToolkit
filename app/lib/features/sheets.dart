// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/i18n.dart';
import '../core/services.dart';
import '../core/email_auth.dart';
import '../core/state.dart';
import '../engines/types.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'email_auth_sheet.dart';

Future<T?> _sheet<T>(BuildContext context, Widget child) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
      builder: (_) => child,
    );

/// Choix parmi les 15 langues.
Future<void> showLanguageSheet(BuildContext context, WidgetRef ref) => _sheet(context, Consumer(builder: (context, ref, _) {
      final s = ref.watch(settingsProvider);
      final t = s.strings;
      return DraggableScrollableSheet(
        expand: false,
        initialChildSize: .75,
        maxChildSize: .95,
        builder: (context, scroll) => Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 12),
            child: Align(alignment: AlignmentDirectional.centerStart, child: Text(t('modal.language', {'n': langs.length}), style: Theme.of(context).textTheme.titleLarge)),
          ),
          Expanded(
            child: ListView(controller: scroll, children: [
              for (final l in langs)
                ListTile(
                  title: Text(l.native, style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text(l.code.toUpperCase()),
                  trailing: l.code == s.lang ? Icon(Icons.check_circle_rounded, color: context.pal.primary) : null,
                  onTap: () async {
                    await ref.read(settingsProvider.notifier).setLang(l.code);
                    if (context.mounted) Navigator.pop(context);
                  },
                ),
            ]),
          ),
        ]),
      );
    }));

/// Connexion demandée avant une tâche serveur. Renvoie true si une session existe ensuite.
Future<bool> showLoginSheet(BuildContext context, WidgetRef ref) async {
  final error = ValueNotifier<String?>(null);
  final r = await _sheet<bool>(context, Consumer(builder: (context, ref, _) {
    final t = ref.watch(tProvider);
    final loading = ref.watch(sessionProvider).loading;
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 0, 24, 28),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Icon(Icons.cloud_sync_rounded, size: 40, color: context.pal.primary),
        const SizedBox(height: 12),
        Text(t('modal.login.title'), style: Theme.of(context).textTheme.titleLarge, textAlign: TextAlign.center),
        const SizedBox(height: 8),
        Text(t('modal.login.sub'), style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: context.pal.muted), textAlign: TextAlign.center),
        const SizedBox(height: 20),
        ValueListenableBuilder(valueListenable: error, builder: (_, e, _) => _SheetError(e)),
        FilledButton.icon(
          onPressed: loading
              ? null
              : () async {
                  error.value = null;
                  try {
                    final me = await ref.read(sessionProvider.notifier).signInGoogle();
                    if (me != null && context.mounted) Navigator.pop(context, true);
                  } on Object catch (e) {
                    if (context.mounted) error.value = errorText(t, e);
                  }
                },
          icon: loading ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.account_circle_rounded),
          label: Text(t('modal.login.google')),
        ),
        if (EmailAuth.available) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: loading
                ? null
                : () async {
                    if (await showEmailAuthSheet(context) && context.mounted) Navigator.pop(context, true);
                  },
            icon: const Icon(Icons.mail_outline_rounded),
            label: Text(t('modal.login.email')),
          ),
        ],
        const SizedBox(height: 10),
        OutlinedButton(
          onPressed: loading
              ? null
              : () async {
                  error.value = null;
                  try {
                    await ref.read(sessionProvider.notifier).ensure();
                    if (context.mounted) Navigator.pop(context, true);
                  } on Object catch (e) {
                    if (context.mounted) error.value = errorText(t, e);
                  }
                },
          child: Text(t('modal.login.guest')),
        ),
      ]),
    );
  }));
  return r ?? false;
}

/// Erreur affichée dans la fenêtre : un message en bas de l'écran resterait caché derrière elle.
class _SheetError extends StatelessWidget {
  const _SheetError(this.message);
  final String? message;
  @override
  Widget build(BuildContext context) {
    final m = message;
    if (m == null) return const SizedBox.shrink();
    final p = context.pal;
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Semantics(
        liveRegion: true,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.error_outline_rounded, size: 20, color: p.dangerInk),
          const SizedBox(width: 8),
          Expanded(child: Text(m, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: p.dangerInk))),
        ]),
      ),
    );
  }
}

enum RewardChoice { watched, premium, none }

/// Quota serveur atteint : vidéo récompensée ou Premium.
/// [manual] : ouvert depuis Compte & Réglages, sans quota atteint (le texte le dit autrement).
Future<RewardChoice> showRewardSheet(BuildContext context, WidgetRef ref, {bool ai = false, bool manual = false}) async {
  final r = await _sheet<RewardChoice>(context, _RewardSheet(ai: ai, manual: manual));
  return r ?? RewardChoice.none;
}

class _RewardSheet extends ConsumerStatefulWidget {
  const _RewardSheet({required this.ai, this.manual = false});
  final bool ai;
  final bool manual;
  @override
  ConsumerState<_RewardSheet> createState() => _RewardSheetState();
}

class _RewardSheetState extends ConsumerState<_RewardSheet> {
  bool _waiting = false;
  String? _error;

  Future<void> _watch() async {
    final t = ref.read(tProvider);
    setState(() => _error = null);
    final int before;
    try {
      final me = await ref.read(sessionProvider.notifier).ensure();
      before = me.rewardCredits;
      if (!await Ads.instance.showRewarded(me.id)) throw ToolError('generic');
    } on Object catch (e) {
      if (mounted) setState(() => _error = errorText(t, e));
      return;
    }
    if (!mounted) return;
    setState(() => _waiting = true);
    // AdMob prévient l'API (SSV) : on attend le crédit quelques secondes.
    for (var i = 0; i < 10; i++) {
      final m = await ref.read(sessionProvider.notifier).refresh();
      if (m != null && m.rewardCredits > before) break;
      await Future<void>.delayed(const Duration(seconds: 1));
    }
    if (mounted) Navigator.pop(context, RewardChoice.watched);
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final me = ref.watch(sessionProvider).me;
    final p = context.pal;
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 0, 24, 28),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(
          width: 56, height: 56, alignment: Alignment.center,
          decoration: BoxDecoration(color: p.accentContainer, shape: BoxShape.circle),
          child: Icon(widget.ai ? Icons.auto_awesome_rounded : Icons.play_circle_rounded, color: p.onAccentContainer, size: 30),
        ),
        const SizedBox(height: 12),
        Text(t(widget.ai ? 'modal.ai.title' : widget.manual ? 'settings.unlockServer' : 'modal.reward.title'), style: Theme.of(context).textTheme.titleLarge, textAlign: TextAlign.center),
        const SizedBox(height: 8),
        Text(
          widget.ai
              ? t('modal.ai.sub')
              : widget.manual
                  ? t('settings.unlockServerSub')
                  : t('modal.reward.sub', {'used': me?.serverUsed ?? 1, 'max': me?.serverLimit ?? 1}),
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: p.muted),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 20),
        if (_waiting)
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)),
            const SizedBox(width: 10),
            Text(t('modal.reward.wait')),
          ])
        else ...[
          _SheetError(_error),
          FilledButton.icon(onPressed: _watch, icon: const Icon(Icons.play_arrow_rounded), label: Text(t('modal.reward.watch'))),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: () => Navigator.pop(context, RewardChoice.premium),
            icon: Icon(Icons.workspace_premium_rounded, color: p.accent),
            label: Text(t('modal.reward.premium')),
          ),
        ],
      ]),
    );
  }
}

/// Bouton « Premium » des en-têtes.
class PremiumChip extends ConsumerWidget {
  const PremiumChip({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tProvider);
    final me = ref.watch(sessionProvider).me;
    final p = context.pal;
    if (me?.isPremium == true) {
      return Chip(avatar: Icon(Icons.workspace_premium_rounded, size: 16, color: p.onAccentContainer), label: Text(t('badge.premium')), backgroundColor: p.accentContainer, side: BorderSide.none);
    }
    return ActionChip(
      avatar: Icon(Icons.workspace_premium_rounded, size: 16, color: p.onAccentContainer),
      label: Text(t('nav.premium'), style: TextStyle(color: p.onAccentContainer, fontWeight: FontWeight.w700)),
      backgroundColor: p.accentContainer,
      side: BorderSide.none,
      onPressed: () => context.push('/premium'),
    );
  }
}

class LangChip extends ConsumerWidget {
  const LangChip({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    return ActionChip(
      avatar: const Icon(Icons.translate_rounded, size: 16),
      label: Text(s.lang.toUpperCase()),
      onPressed: () => showLanguageSheet(context, ref),
    );
  }
}

String langLabel(Strings t) => t('settings.languagesCount', {'n': langs.length});
