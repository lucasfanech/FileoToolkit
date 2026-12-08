// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/catalog.dart';
import '../core/history.dart';
import '../core/sniff.dart';
import '../core/state.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Historique local (maquette 08) : rien ne quitte l'appareil.
class HistoryScreen extends ConsumerStatefulWidget {
  const HistoryScreen({super.key});
  @override
  ConsumerState<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends ConsumerState<HistoryScreen> {
  String? _family;

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final lang = ref.watch(settingsProvider).lang;
    final all = ref.watch(historyProvider);
    final catalog = ref.watch(catalogProvider);
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final items = all.where((e) => _family == null || catalog.byId(e.toolId)?.family == _family).toList();
    final fams = [for (final f in families) if (all.any((e) => catalog.byId(e.toolId)?.family == f)) f];
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    String group(DateTime d) {
      final day = DateTime(d.year, d.month, d.day);
      if (day == today) return t('history.today');
      if (day == today.subtract(const Duration(days: 1))) return t('history.yesterday');
      return t('history.older');
    }

    final rows = <Widget>[];
    String? last;
    for (final e in items) {
      final g = group(e.at);
      if (g != last) {
        rows.add(Padding(padding: const EdgeInsets.fromLTRB(4, 16, 4, 8), child: Text(g, style: tt.titleMedium)));
        last = g;
      }
      final tool = catalog.byId(e.toolId);
      final out = e.outputs.isEmpty ? null : e.outputs.first;
      rows.add(Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Dismissible(
          key: ValueKey(e.id),
          direction: DismissDirection.endToStart,
          background: Container(
            alignment: AlignmentDirectional.centerEnd,
            padding: const EdgeInsets.symmetric(horizontal: 20),
            decoration: BoxDecoration(color: p.dangerBg, borderRadius: BorderRadius.circular(18)),
            child: Icon(Icons.delete_outline_rounded, color: p.dangerInk),
          ),
          onDismissed: (_) => ref.read(historyProvider.notifier).remove(e.id),
          child: Tile(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            onTap: () => context.push('/result', extra: e),
            child: Row(children: [
              Container(
                width: 44, height: 44,
                decoration: BoxDecoration(color: familyColors(context, tool?.family ?? '').$1, borderRadius: BorderRadius.circular(12)),
                child: Icon(mimeIcon(out?.mime), color: familyColors(context, tool?.family ?? '').$2),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(e.outputs.length == 1 ? out!.name : t('common.files', {'n': e.outputs.length}), style: tt.titleSmall, maxLines: 1, overflow: TextOverflow.ellipsis),
                  const SizedBox(height: 2),
                  Text(
                    [t('tools.${e.toolId}.name'), if (e.sizeAfter != null) formatBytes(e.sizeAfter!, lang), TimeOfDay.fromDateTime(e.at).format(context)].join(' · '),
                    style: tt.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis,
                  ),
                ]),
              ),
              const SizedBox(width: 6),
              RunBadge(server: !e.local, label: e.local ? t('badge.localShort') : t('badge.serverShort')),
            ]),
          ),
        ),
      ));
    }

    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t('history.title')),
          Text(t('history.subtitle'), style: tt.bodySmall),
        ]),
        actions: [
          if (all.isNotEmpty)
            TextButton(
              onPressed: () async {
                final ok = await showDialog<bool>(
                  context: context,
                  builder: (c) => AlertDialog(
                    content: Text(t('history.confirmClear')),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(c, false), child: Text(t('common.cancel'))),
                      FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(t('history.clearAll'))),
                    ],
                  ),
                );
                if (ok == true) ref.read(historyProvider.notifier).clear();
              },
              child: Text(t('history.clearAll')),
            ),
          const SizedBox(width: 8),
        ],
      ),
      body: all.isEmpty
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Icon(Icons.history_rounded, size: 56, color: p.muted),
                  const SizedBox(height: 12),
                  Text(t('history.empty'), textAlign: TextAlign.center, style: tt.bodyLarge?.copyWith(color: p.muted)),
                ]),
              ),
            )
          : ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
              SizedBox(
                height: 44,
                child: ListView(scrollDirection: Axis.horizontal, children: [
                  ChoiceChip(label: Text(t('history.all')), selected: _family == null, onSelected: (_) => setState(() => _family = null)),
                  for (final f in fams)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(start: 8),
                      child: ChoiceChip(label: Text(t('family.$f')), selected: _family == f, onSelected: (_) => setState(() => _family = f)),
                    ),
                ]),
              ),
              ...rows,
            ]),
    );
  }
}
