// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:pdfrx/pdfrx.dart';

import '../../core/i18n.dart';
import '../../engines/types.dart';
import '../../ui/theme.dart';

/// Vignettes à sélectionner (extraire/supprimer des pages).
class PagePicker extends StatelessWidget {
  const PagePicker({super.key, required this.file, required this.t, required this.selected, required this.onChanged});
  final InFile file;
  final Strings t;
  final Set<int> selected;
  final ValueChanged<Set<int>> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    return PdfDocumentViewBuilder.file(
      file.file.path,
      builder: (context, doc) {
        if (doc == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
        final n = doc.pages.length;
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text(selected.isEmpty ? t('tool.selectPages') : t('tool.selectedPages', {'n': selected.length}), style: Theme.of(context).textTheme.labelLarge)),
            IconButton(tooltip: 'All', icon: const Icon(Icons.select_all_rounded), onPressed: () => onChanged({for (var i = 0; i < n; i++) i})),
            IconButton(tooltip: 'None', icon: const Icon(Icons.deselect_rounded), onPressed: () => onChanged({})),
          ]),
          const SizedBox(height: 8),
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 3, mainAxisSpacing: 10, crossAxisSpacing: 10, childAspectRatio: .72),
            itemCount: n,
            itemBuilder: (context, i) {
              final on = selected.contains(i);
              return Semantics(
                selected: on,
                button: true,
                label: t('common.page', {'n': i + 1}),
                child: GestureDetector(
                  onTap: () => onChanged(on ? ({...selected}..remove(i)) : {...selected, i}),
                  child: Container(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: on ? p.primary : p.outline, width: on ? 3 : 1),
                      color: p.surface,
                    ),
                    padding: const EdgeInsets.all(4),
                    child: Stack(children: [
                      Positioned.fill(child: PdfPageView(document: doc, pageNumber: i + 1, maximumDpi: 60)),
                      Positioned(
                        left: 4, bottom: 4,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(color: on ? p.primary : p.surfaceHigh, borderRadius: BorderRadius.circular(6)),
                          child: Text('${i + 1}', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: on ? p.onPrimary : p.ink)),
                        ),
                      ),
                      if (on) Positioned(right: 2, top: 2, child: Icon(Icons.check_circle_rounded, color: p.primary)),
                    ]),
                  ),
                ),
              );
            },
          ),
        ]);
      },
    );
  }
}

/// Réordonner et tourner les pages.
class PageOrganizer extends StatelessWidget {
  const PageOrganizer({super.key, required this.file, required this.t, required this.order, required this.onChanged});
  final InFile file;
  final Strings t;
  final List<({int index, int rotate})>? order;
  final ValueChanged<List<({int index, int rotate})>> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    return PdfDocumentViewBuilder.file(
      file.file.path,
      builder: (context, doc) {
        if (doc == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
        final list = order ?? [for (var i = 0; i < doc.pages.length; i++) (index: i, rotate: 0)];
        if (order == null) WidgetsBinding.instance.addPostFrameCallback((_) => onChanged(list));
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(t('tool.dragToReorder'), style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 8),
          ReorderableListView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            buildDefaultDragHandles: false,
            itemCount: list.length,
            onReorder: (a, b) {
              final l = [...list];
              final x = l.removeAt(a);
              l.insert(b > a ? b - 1 : b, x);
              onChanged(l);
            },
            itemBuilder: (context, i) {
              final e = list[i];
              return Padding(
                key: ValueKey(e.index),
                padding: const EdgeInsets.only(bottom: 8),
                child: Material(
                  color: p.surface,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: p.outline)),
                  child: Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(children: [
                      ReorderableDragStartListener(index: i, child: Padding(padding: const EdgeInsets.all(8), child: Icon(Icons.drag_indicator_rounded, color: p.muted))),
                      SizedBox(
                        width: 56, height: 72,
                        child: RotatedBox(quarterTurns: (e.rotate ~/ 90) % 4, child: PdfPageView(document: doc, pageNumber: e.index + 1, maximumDpi: 50)),
                      ),
                      const SizedBox(width: 12),
                      Expanded(child: Text(t('common.page', {'n': e.index + 1}), style: Theme.of(context).textTheme.titleSmall)),
                      IconButton(
                        tooltip: t('tool.rotateLeft'),
                        icon: const Icon(Icons.rotate_left_rounded),
                        onPressed: () => onChanged([...list]..[i] = (index: e.index, rotate: (e.rotate + 270) % 360)),
                      ),
                      IconButton(
                        tooltip: t('tool.rotateRight'),
                        icon: const Icon(Icons.rotate_right_rounded),
                        onPressed: () => onChanged([...list]..[i] = (index: e.index, rotate: (e.rotate + 90) % 360)),
                      ),
                      IconButton(
                        tooltip: t('common.remove'),
                        icon: const Icon(Icons.delete_outline_rounded),
                        onPressed: list.length <= 1 ? null : () => onChanged([...list]..removeAt(i)),
                      ),
                    ]),
                  ),
                ),
              );
            },
          ),
        ]);
      },
    );
  }
}
