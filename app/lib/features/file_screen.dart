// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/catalog.dart';
import '../core/sniff.dart';
import '../core/state.dart';
import '../engines/pdf.dart' as pdf;
import '../engines/types.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// « Fichier reçu » : type détecté par signature, actions recommandées.
class FileScreen extends ConsumerStatefulWidget {
  const FileScreen({super.key, required this.files});
  final List<InFile> files;
  @override
  ConsumerState<FileScreen> createState() => _FileScreenState();
}

class _FileScreenState extends ConsumerState<FileScreen> {
  late List<InFile> _files = widget.files;
  int? _pages;
  var _size = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    var size = 0;
    for (final f in _files) {
      size += await f.file.length();
    }
    int? pages;
    if (_files.length == 1 && _files.first.mime == 'application/pdf') {
      try {
        pages = await pdf.pageCount(_files.first.file);
      } on Object {
        pages = null;
      }
    }
    if (mounted) {
      setState(() {
        _size = size;
        _pages = pages;
      });
    }
  }

  Future<void> _change() async {
    final f = await pickFiles();
    if (f.isEmpty) return;
    setState(() {
      _files = f;
      _pages = null;
    });
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final lang = ref.watch(settingsProvider).lang;
    final catalog = ref.watch(catalogProvider);
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    if (_files.isEmpty) return Scaffold(appBar: AppBar(), body: Center(child: Text(t('errors.noFiles'))));
    final first = _files.first;
    final sameType = _files.every((f) => f.mime == first.mime);
    var tools = sameType ? catalog.forMime(first.mime) : <Tool>[];
    if (_files.length > 1) tools = tools.where((x) => x.maxFiles > 1).toList();
    final zip = catalog.byId('archive.zip');
    final info = catalog.byId('file.info');
    final recommended = tools.take(5).toList();
    final others = [...tools.skip(5), ?zip, if (_files.length == 1) ?info];

    final ext = first.ext.toUpperCase();
    final subtitle = [
      if (_files.length > 1) t('common.files', {'n': _files.length}) else (first.mime == null ? t('file.unknown') : ext),
      formatBytes(_size, lang),
      if (_pages != null) t(_pages == 1 ? 'common.pagesOne' : 'common.pages', {'n': _pages}),
    ].join(' · ');

    void go(String id) => context.pushReplacement('/tool/$id', extra: _files);

    return Scaffold(
      appBar: AppBar(
        title: Text(t('file.received')),
        actions: [TextButton(onPressed: _change, child: Text(t('common.change'))), const SizedBox(width: 8)],
      ),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 32), children: [
        Tile(
          child: Row(children: [
            Container(
              width: 52, height: 52,
              decoration: BoxDecoration(color: p.accentContainer, borderRadius: BorderRadius.circular(14)),
              child: Icon(mimeIcon(first.mime), color: p.onAccentContainer),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(_files.length == 1 ? first.name : _files.map((f) => f.name).join(', '), style: tt.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
                const SizedBox(height: 2),
                Text(subtitle, style: tt.bodySmall),
                const SizedBox(height: 8),
                if (first.mime != null) RunBadge(server: false, label: t('file.verified')),
              ]),
            ),
          ]),
        ),
        if (recommended.isEmpty) ...[
          // Plusieurs fichiers peuvent toujours être réunis dans un ZIP, proposé juste en dessous.
          if (_files.length == 1) ...[
            const SizedBox(height: 24),
            Text(t('file.unsupported'), style: tt.bodyLarge, textAlign: TextAlign.center),
          ],
        ] else ...[
          SectionTitle(t('file.recommended'), trailing: Text(t('file.forType', {'ext': first.ext}), style: tt.bodySmall)),
          for (var i = 0; i < recommended.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: ToolRow(tool: recommended[i], t: t, highlight: i == 0, onTap: () => go(recommended[i].id)),
            ),
        ],
        if (others.isNotEmpty) ...[
          SectionTitle(t('file.other')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final o in others) ActionChip(avatar: Icon(toolIcon(o.icon), size: 18), label: Text(t('tools.${o.id}.name')), onPressed: () => go(o.id)),
          ]),
        ],
      ]),
    );
  }
}
