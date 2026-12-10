// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/config.dart';
import '../core/i18n.dart';
import '../core/services.dart';
import '../core/state.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'sheets.dart';

/// Compte et réglages (maquette 10).
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tProvider);
    final s = ref.watch(settingsProvider);
    final session = ref.watch(sessionProvider);
    final me = session.me;
    final p = context.pal;
    final tt = Theme.of(context).textTheme;

    String planName() => switch (me?.plan) {
          'premium' => t('plan.premium'),
          'lifetime' => t('plan.lifetime'),
          'free' => t('plan.free'),
          _ => t('plan.guest'),
        };

    Widget group(String title, List<Widget> children) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(padding: const EdgeInsets.fromLTRB(4, 20, 4, 8), child: Text(title, style: tt.titleSmall?.copyWith(color: p.primary))),
          Tile(padding: EdgeInsets.zero, child: Column(children: children)),
        ]);
    void open(String path) => launchUrl(sitePage(s.lang, path));

    return Scaffold(
      appBar: AppBar(title: Text(t('settings.title'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 32), children: [
        Tile(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              CircleAvatar(
                radius: 24,
                backgroundColor: p.primaryContainer,
                child: Icon(me?.isGoogle == true ? Icons.account_circle_rounded : Icons.person_outline_rounded, color: p.onPrimaryContainer),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(me?.email ?? (me == null ? t('settings.notSignedIn') : t('settings.guest')), style: tt.titleMedium, overflow: TextOverflow.ellipsis),
                  Text(planName(), style: tt.bodySmall),
                ]),
              ),
              if (me?.isPremium ?? false) RunBadge(server: false, label: t('badge.premium')),
            ]),
            if (me != null) ...[
              const SizedBox(height: 12),
              Row(children: [
                Icon(Icons.cloud_sync_rounded, size: 18, color: p.muted),
                const SizedBox(width: 8),
                Expanded(child: Text(t('settings.serverToday', {'left': me.serverLeft, 'max': me.serverLimit}), style: tt.bodyMedium)),
                if (me.rewardCredits > 0) Text(t('settings.credits', {'n': me.rewardCredits}), style: tt.bodySmall),
              ]),
              // Comptes gratuits : autant de vidéos que voulu, chacune ajoute un crédit (valable 24 h).
              if (!me.isPremium) ...[
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => showRewardSheet(context, ref),
                  icon: const Icon(Icons.play_circle_rounded),
                  label: Text(t('premium.rewarded')),
                ),
              ],
            ],
            const SizedBox(height: 12),
            if (me?.isGoogle != true)
              FilledButton.icon(
                onPressed: session.loading
                    ? null
                    : () async {
                        try {
                          await ref.read(sessionProvider.notifier).signInGoogle();
                        } on Object catch (e) {
                          if (context.mounted) toast(context, errorText(t, e));
                        }
                      },
                icon: const Icon(Icons.login_rounded),
                label: Text(t('settings.signIn')),
              ),
            if (!(me?.isPremium ?? false)) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => context.push('/premium'),
                icon: Icon(Icons.workspace_premium_rounded, color: p.accent),
                label: Text(t('nav.premium')),
              ),
              if (me != null)
                TextButton.icon(
                  onPressed: () => _promoDialog(context, ref),
                  icon: const Icon(Icons.redeem_rounded),
                  label: Text(t('settings.promo')),
                ),
            ],
          ]),
        ),
        group(t('settings.appearance'), [
          ListTile(
            leading: const Icon(Icons.translate_rounded),
            title: Text(t('settings.language')),
            subtitle: Text('${langOf(s.lang).native} · ${t('settings.languagesCount', {'n': langs.length})}'),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () => showLanguageSheet(context, ref),
          ),
          ListTile(leading: const Icon(Icons.accessibility_new_rounded), title: Text(t('settings.a11y')), subtitle: Text(t('settings.a11y.d'))),
        ]),
        group(t('settings.privacy'), [
          ListTile(leading: const Icon(Icons.cookie_outlined), title: Text(t('settings.adConsent')), onTap: () => Ads.instance.privacyOptions()),
          ListTile(leading: const Icon(Icons.shield_outlined), title: Text(t('settings.privacyPolicy')), trailing: const Icon(Icons.open_in_new_rounded, size: 18), onTap: () => open('legal/privacy/')),
          ListTile(leading: const Icon(Icons.description_outlined), title: Text(t('settings.terms')), trailing: const Icon(Icons.open_in_new_rounded, size: 18), onTap: () => open('legal/terms/')),
          ListTile(leading: const Icon(Icons.gavel_rounded), title: Text(t('settings.legal')), trailing: const Icon(Icons.open_in_new_rounded, size: 18), onTap: () => open('legal/legal-notice/')),
          ListTile(leading: const Icon(Icons.info_outline_rounded), title: Text(t('settings.about')), trailing: const Icon(Icons.open_in_new_rounded, size: 18), onTap: () => open('legal/about/')),
          ListTile(
            leading: const Icon(Icons.mail_outline_rounded),
            title: Text(t('settings.contact')),
            subtitle: const Text(Config.contactEmail),
            onTap: () => launchUrl(Uri(scheme: 'mailto', path: Config.contactEmail, query: 'subject=Fileo%20Toolkit%20Android')),
          ),
        ]),
        if (me != null)
          group(t('settings.account'), [
            if (me.isGoogle)
              ListTile(leading: const Icon(Icons.logout_rounded), title: Text(t('settings.signOut')), onTap: () => ref.read(sessionProvider.notifier).signOut()),
            ListTile(
              leading: Icon(Icons.delete_forever_rounded, color: p.dangerInk),
              title: Text(t('settings.deleteAccount'), style: TextStyle(color: p.dangerInk)),
              onTap: () async {
                final ok = await showDialog<bool>(
                  context: context,
                  builder: (c) => AlertDialog(
                    content: Text(t('settings.deleteConfirm')),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(c, false), child: Text(t('common.cancel'))),
                      FilledButton(
                        style: FilledButton.styleFrom(backgroundColor: p.dangerInk),
                        onPressed: () => Navigator.pop(c, true),
                        child: Text(t('common.delete')),
                      ),
                    ],
                  ),
                );
                if (ok != true) return;
                try {
                  await ref.read(sessionProvider.notifier).deleteAccount();
                  if (context.mounted) toast(context, t('settings.deleted'));
                } on Object catch (e) {
                  if (context.mounted) toast(context, errorText(t, e));
                }
              },
            ),
          ]),
        const SizedBox(height: 20),
        Center(child: Text(t('settings.version', {'v': Config.version}), style: tt.bodySmall)),
      ]),
    );
  }
}

/// Saisie d'un code promo : un code valide débloque le Premium à vie sur le compte.
Future<void> _promoDialog(BuildContext context, WidgetRef ref) async {
  final t = ref.read(tProvider);
  final controller = TextEditingController();
  final code = await showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(t('settings.promo')),
      content: TextField(
        controller: controller,
        autofocus: true,
        textCapitalization: TextCapitalization.characters,
        autocorrect: false,
        enableSuggestions: false,
        decoration: InputDecoration(hintText: t('settings.promoHint')),
        onSubmitted: (v) => Navigator.pop(c, v),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c), child: Text(t('common.cancel'))),
        FilledButton(onPressed: () => Navigator.pop(c, controller.text), child: Text(t('settings.promoApply'))),
      ],
    ),
  );
  controller.dispose();
  if (code == null || code.trim().isEmpty) return;
  try {
    await ref.read(sessionProvider.notifier).redeemPromo(code.trim());
    if (context.mounted) toast(context, t('settings.promoOk'));
  } on Object catch (e) {
    if (context.mounted) toast(context, errorText(t, e));
  }
}
