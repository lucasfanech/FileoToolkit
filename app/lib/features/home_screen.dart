// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/catalog.dart';
import '../core/state.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'scanner.dart';
import 'sheets.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  Future<void> _import(BuildContext context) async {
    final files = await pickFiles();
    if (files.isNotEmpty && context.mounted) context.push('/file', extra: files);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tProvider);
    final catalog = ref.watch(catalogProvider);
    final settings = ref.watch(settingsProvider);
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final popular = catalog.popular.take(4).toList();
    final recent = [for (final id in settings.recent) ?catalog.byId(id)].take(6).toList();
    final favs = [for (final id in settings.favorites) ?catalog.byId(id)];
    // Tablette : plus de colonnes pour que catégories et favoris tiennent sans faire défiler.
    final wide = MediaQuery.sizeOf(context).width >= 600;

    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: CustomScrollView(slivers: [
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            sliver: SliverToBoxAdapter(
              child: Row(children: [
                ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.asset('assets/images/logo.png', width: 44, height: 44)),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(t('app.short'), style: tt.titleLarge),
                    Text(t('app.toolsCount', {'n': catalog.tools.length}), style: tt.bodySmall),
                  ]),
                ),
                const LangChip(),
                const SizedBox(width: 6),
                const PremiumChip(),
              ]),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
            sliver: SliverToBoxAdapter(
              child: Material(
                color: p.surface,
                shape: StadiumBorder(side: BorderSide(color: p.outline)),
                child: InkWell(
                  customBorder: const StadiumBorder(),
                  onTap: () => context.go('/tools?focus=1'),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
                    child: Row(children: [
                      Icon(Icons.search_rounded, color: p.muted),
                      const SizedBox(width: 12),
                      Expanded(child: Text(t('home.search'), style: tt.bodyLarge?.copyWith(color: p.muted), overflow: TextOverflow.ellipsis)),
                      Icon(Icons.qr_code_scanner_rounded, color: p.primary),
                    ]),
                  ),
                ),
              ),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
            sliver: SliverToBoxAdapter(
              child: Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(color: p.primaryContainer, borderRadius: BorderRadius.circular(24)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(t('home.heroTitle'), style: tt.headlineSmall?.copyWith(color: p.onPrimaryContainer)),
                  const SizedBox(height: 6),
                  Text(t('home.heroSub'), style: tt.bodyMedium?.copyWith(color: p.onPrimaryContainer.withValues(alpha: .85))),
                  const SizedBox(height: 16),
                  Row(children: [
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: () => _import(context),
                        icon: const Icon(Icons.upload_file_rounded),
                        label: Text(t('home.import'), overflow: TextOverflow.ellipsis),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Tooltip(
                      message: t('home.camera'),
                      child: Material(
                        color: p.surface,
                        borderRadius: BorderRadius.circular(16),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(16),
                          onTap: () => startScan(context, ref),
                          child: SizedBox(width: 56, height: 52, child: Icon(Icons.photo_camera_rounded, color: p.accent)),
                        ),
                      ),
                    ),
                  ]),
                ]),
              ),
            ),
          ),
          // Catégories d'abord, puis favoris et récents.
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            sliver: SliverToBoxAdapter(
              child: SectionTitle(t('home.categories'), trailing: Text(t('home.familiesCount', {'n': families.length}), style: tt.bodySmall)),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            sliver: SliverGrid.count(
              crossAxisCount: wide ? 6 : 3,
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: 1.05,
              children: [
                for (final f in families)
                  if (catalog.family(f).isNotEmpty)
                    Tile(
                      padding: const EdgeInsets.all(8),
                      onTap: () => f == 'scan' ? startScan(context, ref) : context.go('/tools?family=$f'),
                      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                        Icon(familyIcons[f], color: f == 'pdf' || f == 'video' ? p.accent : p.primary, size: 26),
                        const SizedBox(height: 8),
                        Text(t('family.$f'), style: tt.labelLarge, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis),
                      ]),
                    ),
              ],
            ),
          ),
          if (favs.isNotEmpty) ..._toolStrip(context, t('home.favorites'), favs, t),
          if (recent.isNotEmpty) ..._toolStrip(context, t('home.recent'), recent, t),
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            sliver: SliverToBoxAdapter(
              child: SectionTitle(t('home.popular'), trailing: TextButton(onPressed: () => context.go('/tools'), child: Text(t('common.seeAll')))),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
            sliver: SliverGrid.count(
              crossAxisCount: wide ? 4 : 2,
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 1.45,
              children: [for (final tool in popular) _PopularTile(tool: tool)],
            ),
          ),
        ]),
      ),
    );
  }

  List<Widget> _toolStrip(BuildContext context, String title, List<Tool> tools, dynamic t) => [
        SliverPadding(padding: const EdgeInsets.symmetric(horizontal: 16), sliver: SliverToBoxAdapter(child: SectionTitle(title))),
        SliverToBoxAdapter(
          child: SizedBox(
            height: 44,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              scrollDirection: Axis.horizontal,
              itemCount: tools.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (_, i) => ActionChip(
                avatar: Icon(toolIcon(tools[i].icon), size: 18),
                label: Text(t('tools.${tools[i].id}.name')),
                onPressed: () => openTool(context, tools[i]),
              ),
            ),
          ),
        ),
      ];
}

class _PopularTile extends ConsumerWidget {
  const _PopularTile({required this.tool});
  final Tool tool;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tProvider);
    final (bg, fg) = familyColors(context, tool.family);
    final tt = Theme.of(context).textTheme;
    return Tile(
      color: bg,
      border: false,
      radius: 22,
      onTap: () => openTool(context, tool),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(toolIcon(tool.icon), color: fg, size: 26),
          const Spacer(),
          toolBadge(t, tool),
        ]),
        const Spacer(),
        Text(t('tools.${tool.id}.name'), style: tt.titleMedium?.copyWith(color: fg), maxLines: 1, overflow: TextOverflow.ellipsis),
        Text(t('tools.${tool.id}.desc'), style: tt.bodySmall?.copyWith(color: fg.withValues(alpha: .8)), maxLines: 1, overflow: TextOverflow.ellipsis),
      ]),
    );
  }
}

/// Ouvre un outil (le scanner lance directement la caméra).
void openTool(BuildContext context, Tool tool) {
  if (tool.id == 'scan.document') {
    startScanFromContext(context);
    return;
  }
  context.push('/tool/${tool.id}');
}
