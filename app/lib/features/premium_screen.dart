// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:purchases_flutter/purchases_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/config.dart';
import '../core/services.dart';
import '../core/state.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'sheets.dart';

/// Offre Premium (maquette 09) : abonnements Google Play via RevenueCat, mêmes droits sur le site.
class PremiumScreen extends ConsumerStatefulWidget {
  const PremiumScreen({super.key});
  @override
  ConsumerState<PremiumScreen> createState() => _PremiumScreenState();
}

class _PremiumScreenState extends ConsumerState<PremiumScreen> {
  String _plan = 'yearly';
  Map<String, Package> _packages = {};
  bool _busy = false;

  /// Prix de référence (cahier des charges) tant que la boutique n'a pas répondu.
  static const _fallback = {'yearly': '29,99 €', 'monthly': '3,99 €', 'lifetime': '59,99 €'};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final me = ref.read(sessionProvider).me;
    if (me == null || !Purchasing.instance.available) return;
    try {
      final p = await Purchasing.instance.packages(me.id);
      if (mounted) setState(() => _packages = p);
    } on Object {
      // Prix de référence affichés.
    }
  }

  String _price(String plan) => _packages[plan]?.storeProduct.priceString ?? _fallback[plan]!;

  Future<void> _buy() async {
    final t = ref.read(tProvider);
    if (!Purchasing.instance.available) {
      toast(context, t('premium.unavailable'));
      return;
    }
    var me = ref.read(sessionProvider).me;
    if (me == null || !me.isGoogle) {
      toast(context, t('premium.signInFirst'));
      final ok = await showLoginSheet(context, ref);
      me = ref.read(sessionProvider).me;
      if (!ok || me == null) return;
      await _load();
    }
    final pkg = _packages[_plan];
    if (pkg == null) {
      if (mounted) toast(context, t('premium.unavailable'));
      return;
    }
    setState(() => _busy = true);
    try {
      final done = await Purchasing.instance.buy(pkg);
      if (done) {
        // Le webhook RevenueCat met à jour l'offre côté API en quelques secondes.
        for (var i = 0; i < 8; i++) {
          final m = await ref.read(sessionProvider.notifier).refresh();
          if (m?.isPremium ?? false) break;
          await Future<void>.delayed(const Duration(seconds: 2));
        }
      }
    } on Object catch (e) {
      if (mounted) toast(context, errorText(t, e));
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final me = ref.watch(sessionProvider).me;
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final active = me?.isPremium ?? false;

    Widget plan(String id, String title, String price, String note, {String? badge}) {
      final on = _plan == id;
      return Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Tile(
          color: on ? p.primaryContainer : null,
          onTap: () => setState(() => _plan = id),
          child: Row(children: [
            Radio<String>(value: id, groupValue: _plan, onChanged: (v) => setState(() => _plan = v!)),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Text(title, style: tt.titleMedium),
                  if (badge != null) ...[
                    const SizedBox(width: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(color: p.accent, borderRadius: BorderRadius.circular(8)),
                      child: Text(badge, style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700)),
                    ),
                  ],
                ]),
                Text(note, style: tt.bodySmall),
              ]),
            ),
            Text(price, style: tt.titleMedium?.copyWith(color: p.primary)),
          ]),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(t('premium.title')), actions: [
        Padding(padding: const EdgeInsetsDirectional.only(end: 12), child: Chip(label: Text(t('premium.platforms')), side: BorderSide.none, backgroundColor: p.surfaceHigh)),
      ]),
      body: ListView(padding: EdgeInsets.fromLTRB(16, 4, 16, 24 + MediaQuery.paddingOf(context).bottom), children: [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            gradient: LinearGradient(colors: [p.primary, Color.lerp(p.primary, p.accent, .55)!], begin: Alignment.topLeft, end: Alignment.bottomRight),
            borderRadius: BorderRadius.circular(24),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Icon(Icons.workspace_premium_rounded, color: Colors.white, size: 36),
            const SizedBox(height: 10),
            Text(t('premium.headline'), style: tt.headlineSmall?.copyWith(color: Colors.white)),
            const SizedBox(height: 6),
            Text(t('premium.sub'), style: tt.bodyMedium?.copyWith(color: Colors.white.withValues(alpha: .9))),
          ]),
        ),
        const SizedBox(height: 16),
        for (final f in const ['f1', 'f2', 'f3', 'f4'])
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(children: [
              Icon(Icons.check_circle_rounded, color: p.localInk, size: 22),
              const SizedBox(width: 12),
              Expanded(child: Text(t('premium.$f'), style: tt.bodyLarge)),
            ]),
          ),
        const SizedBox(height: 16),
        if (active)
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: p.localBg, borderRadius: BorderRadius.circular(18)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(t('premium.active'), style: tt.titleMedium?.copyWith(color: p.localInk)),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => launchUrl(Uri.parse('https://play.google.com/store/account/subscriptions?package=app.fileo.toolkit'), mode: LaunchMode.externalApplication),
                child: Text(t('premium.manage')),
              ),
            ]),
          )
        else ...[
          plan('yearly', t('premium.yearly'), _price('yearly'), t('premium.yearlyNote', {'price': '2,50 €'}), badge: '-37 %'),
          plan('monthly', t('premium.monthly'), _price('monthly'), t('premium.monthlyNote')),
          plan('lifetime', t('premium.lifetime'), _price('lifetime'), t('premium.lifetimeNote')),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: _busy ? null : _buy,
            child: _busy ? const SizedBox.square(dimension: 22, child: CircularProgressIndicator(strokeWidth: 2.5)) : Text(t('premium.continueGoogle')),
          ),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: () async {
              // On reste sur l'écran : l'utilisateur peut enchaîner plusieurs vidéos pour cumuler des crédits.
              final r = await showRewardSheet(context, ref);
              final n = ref.read(sessionProvider).me?.rewardCredits ?? 0;
              if (r == RewardChoice.watched && context.mounted) toast(context, t('settings.credits', {'n': n}));
            },
            icon: const Icon(Icons.play_circle_rounded),
            label: Text(t('premium.rewarded')),
          ),
        ],
        const SizedBox(height: 8),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          TextButton(
            onPressed: () async {
              await Purchasing.instance.restore();
              await ref.read(sessionProvider.notifier).refresh();
            },
            child: Text(t('premium.restore')),
          ),
          TextButton(
            onPressed: () => launchUrl(sitePage(ref.read(settingsProvider).lang, 'legal/terms/')),
            child: Text(t('premium.terms')),
          ),
        ]),
      ]),
    );
  }
}
