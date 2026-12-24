import 'package:flutter/material.dart';

import '../../core/i18n.dart';
import '../../engines/pdftools.dart';
import '../../engines/types.dart';
import '../../ui/theme.dart';
import '../../ui/widgets.dart';

/// Métadonnées actuelles du PDF ; elles préremplissent les champs à modifier.
class MetaPanel extends StatefulWidget {
  const MetaPanel({super.key, required this.file, required this.t, required this.onLoaded});
  final InFile file;
  final Strings t;
  final ValueChanged<Map<String, Object?>> onLoaded;
  @override
  State<MetaPanel> createState() => _MetaPanelState();
}

class _MetaPanelState extends State<MetaPanel> {
  PdfMeta? _meta;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final m = await readMeta(widget.file.file);
      if (!mounted) return;
      setState(() => _meta = m);
      String cut(String s, int n) => s.length > n ? s.substring(0, n) : s;
      widget.onLoaded({'title': cut(m.title, 300), 'author': cut(m.author, 300), 'subject': cut(m.subject, 300), 'keywords': cut(m.keywords, 500)});
    } on Object catch (e) {
      if (mounted) setState(() => _error = e is ToolError ? e : ToolError('unprocessable_file'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.t;
    final tt = Theme.of(context).textTheme;
    final m = _meta, err = _error;
    if (err != null) return Text(errorText(t, err), style: TextStyle(color: context.pal.dangerInk));
    if (m == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
    final loc = MaterialLocalizations.of(context);
    String date(DateTime? d) => d == null ? '' : '${loc.formatCompactDate(d)} ${loc.formatTimeOfDay(TimeOfDay.fromDateTime(d))}';
    final rows = {
      t('opt.title'): m.title, t('opt.author'): m.author, t('opt.subject'): m.subject, t('opt.keywords'): m.keywords,
      t('meta.creator'): m.creator, t('meta.producer'): m.producer, t('meta.created'): date(m.created), t('meta.modified'): date(m.modified),
    };
    return Tile(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final e in rows.entries)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 120, child: Text(e.key, style: tt.bodySmall)),
              Expanded(child: SelectableText(e.value.isEmpty ? '–' : e.value, style: tt.bodyMedium?.copyWith(fontWeight: FontWeight.w600))),
            ]),
          ),
      ]),
    );
  }
}
