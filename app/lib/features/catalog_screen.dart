// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/catalog.dart';
import '../core/state.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'home_screen.dart';

String _fold(String s) {
  const from = 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿ';
  const to = 'aaaaaaceeeeiiiinooooouuuuyy';
  final b = StringBuffer();
  for (final ch in s.toLowerCase().split('')) {
    final i = from.indexOf(ch);
    b.write(i >= 0 ? to[i] : ch);
  }
  return b.toString();
}

class CatalogScreen extends ConsumerStatefulWidget {
  const CatalogScreen({super.key, this.family, this.focus = false});
  final String? family;
  final bool focus;
  @override
  ConsumerState<CatalogScreen> createState() => _CatalogScreenState();
}

class _CatalogScreenState extends ConsumerState<CatalogScreen> {
  final _q = TextEditingController();
  String? _family;

  @override
  void initState() {
    super.initState();
    _family = widget.family;
  }

  @override
  void didUpdateWidget(CatalogScreen old) {
    super.didUpdateWidget(old);
    if (old.family != widget.family) _family = widget.family;
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  bool _match(Tool tool, String q) {
    if (q.isEmpty) return true;
    final t = ref.read(tProvider);
    final hay = _fold('${t('tools.${tool.id}.name')} ${t('tools.${tool.id}.desc')} ${tool.slug} ${tool.id} ${tool.mimes.join(' ')} ${tool.outExt}');
    return _fold(q).split(RegExp(r'\s+')).every(hay.contains);
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final catalog = ref.watch(catalogProvider);
    final q = _q.text.trim();
    final shown = catalog.tools.where((x) => (_family == null || x.family == _family) && _match(x, q)).toList();
    final fams = [for (final f in families) if (catalog.family(f).isNotEmpty) f];
    final tt = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(title: Text(t('catalog.title'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: TextField(
            controller: _q,
            autofocus: widget.focus,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              prefixIcon: const Icon(Icons.search_rounded),
              hintText: t('catalog.filter', {'n': catalog.tools.length}),
              suffixIcon: q.isEmpty ? null : IconButton(icon: const Icon(Icons.close_rounded), onPressed: () => setState(_q.clear), tooltip: t('common.close')),
            ),
          ),
        ),
        SizedBox(
          height: 48,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            children: [
              ChoiceChip(label: Text(t('catalog.all', {'n': catalog.tools.length})), selected: _family == null, onSelected: (_) => setState(() => _family = null)),
              for (final f in fams)
                Padding(
                  padding: const EdgeInsetsDirectional.only(start: 8),
                  child: ChoiceChip(
                    avatar: Icon(familyIcons[f], size: 16),
                    label: Text('${t('family.$f')} ${catalog.family(f).length}'),
                    selected: _family == f,
                    onSelected: (_) => setState(() => _family = _family == f ? null : f),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: shown.isEmpty
              ? Center(child: Padding(padding: const EdgeInsets.all(32), child: Text(t('catalog.empty', {'q': q}), textAlign: TextAlign.center)))
              : ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 24), children: [
                  for (final f in fams)
                    if (shown.any((x) => x.family == f)) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(4, 16, 4, 8),
                        child: Row(children: [
                          Icon(familyIcons[f], size: 20, color: context.pal.primary),
                          const SizedBox(width: 8),
                          Expanded(child: Text(t('family.$f'), style: tt.titleMedium)),
                          Text(t('catalog.toolsCount', {'n': shown.where((x) => x.family == f).length}), style: tt.bodySmall),
                        ]),
                      ),
                      for (final tool in shown.where((x) => x.family == f))
                        Padding(padding: const EdgeInsets.only(bottom: 8), child: ToolRow(tool: tool, t: t, onTap: () => openTool(context, tool))),
                    ],
                ]),
        ),
      ]),
    );
  }
}

