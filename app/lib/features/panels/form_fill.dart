import 'package:flutter/material.dart';

import '../../core/i18n.dart';
import '../../engines/pdftools.dart';
import '../../engines/types.dart';
import '../../ui/theme.dart';
import '../../ui/widgets.dart';
import 'page_stage.dart';

/// Les champs du formulaire, posés à leur place sur la page : un toucher coche une case ou ouvre la saisie.
class FormFillPanel extends StatefulWidget {
  const FormFillPanel({super.key, required this.file, required this.t, required this.onChanged});
  final InFile file;
  final Strings t;
  /// (index du champ → valeur, nombre de champs)
  final void Function(Map<int, Object> values, int fields) onChanged;
  @override
  State<FormFillPanel> createState() => _FormFillPanelState();
}

class _FormFillPanelState extends State<FormFillPanel> {
  List<FormFieldInfo>? _fields;
  final _values = <int, Object>{};
  Object? _error;
  int _page = 0;

  Strings get t => widget.t;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final f = await readForm(widget.file.file);
      if (!mounted) return;
      setState(() {
        _fields = f;
        if (f.isEmpty) {
          _error = ToolError('no_form');
        } else {
          _page = [for (final x in f) for (final w in x.widgets) w.page].reduce((a, b) => a < b ? a : b);
        }
      });
      widget.onChanged({}, f.length);
    } on Object catch (e) {
      if (mounted) setState(() => _error = e is ToolError ? e : ToolError('unprocessable_file'));
    }
  }

  void _set(FormFieldInfo f, Object v) {
    setState(() => _values[f.index] = v);
    widget.onChanged({..._values}, _fields!.length);
  }

  Object _valueOf(FormFieldInfo f) => _values[f.index] ?? f.value;

  Future<void> _touch(FormFieldInfo f, FormWidget w) async {
    switch (f.kind) {
      case FormKind.check:
        _set(f, _valueOf(f) != true);
      case FormKind.radio:
        if (w.choice != null) _set(f, w.choice!);
      case FormKind.select:
        final v = await showModalBottomSheet<String>(
          context: context,
          showDragHandle: true,
          isScrollControlled: true,
          builder: (c) => ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(c).height * .7),
            child: ListView(shrinkWrap: true, children: [
              for (final o in f.options)
                ListTile(title: Text(o), selected: o == _valueOf(f), trailing: o == _valueOf(f) ? const Icon(Icons.check_rounded) : null, onTap: () => Navigator.pop(c, o)),
            ]),
          ),
        );
        if (v != null && mounted) _set(f, v);
      case FormKind.text || FormKind.multiline:
        final v = await showDialog<String>(context: context, builder: (_) => _TextDialog(t: t, field: f, value: '${_valueOf(f)}'));
        if (v != null && mounted) _set(f, v);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final err = _error;
    if (err != null) {
      return Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: p.dangerBg, borderRadius: BorderRadius.circular(14)),
        child: Text(errorText(t, err), style: TextStyle(color: p.dangerInk, fontWeight: FontWeight.w600)),
      );
    }
    final fields = _fields;
    if (fields == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(t('form.hint'), style: tt.bodySmall),
      const SizedBox(height: 8),
      PageStage(
        file: widget.file,
        t: t,
        page: _page,
        onPage: (n) => setState(() => _page = n),
        overlay: (context, s, _) => Stack(children: [
          for (final f in fields)
            for (final w in f.widgets)
              if (w.page == _page)
                Positioned(
                  left: w.box.left * s.width, top: w.box.top * s.height, width: w.box.width * s.width, height: w.box.height * s.height,
                  child: _field(f, w, w.box.height * s.height),
                ),
        ]),
      ),
    ]);
  }

  Widget _field(FormFieldInfo f, FormWidget w, double h) {
    final p = context.pal;
    final v = _valueOf(f);
    final multi = f.kind == FormKind.multiline;
    final on = f.kind == FormKind.check ? v == true : f.kind == FormKind.radio && v == w.choice;
    final round = f.kind == FormKind.radio;
    return Semantics(
      button: true,
      label: f.name,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: f.readOnly ? null : () => _touch(f, w),
        child: Container(
          alignment: f.kind == FormKind.check || round ? Alignment.center : multi ? Alignment.topLeft : Alignment.centerLeft,
          padding: const EdgeInsets.symmetric(horizontal: 2),
          decoration: BoxDecoration(
            color: f.readOnly ? const Color(0xFFE5E7EB) : Colors.white,
            shape: round ? BoxShape.circle : BoxShape.rectangle,
            border: Border.all(color: p.primary.withValues(alpha: .7)),
          ),
          child: switch (f.kind) {
            FormKind.check => on ? FittedBox(child: Icon(Icons.check_rounded, color: p.primary)) : null,
            FormKind.radio => on ? FractionallySizedBox(widthFactor: .6, heightFactor: .6, child: DecoratedBox(decoration: BoxDecoration(color: p.primary, shape: BoxShape.circle))) : null,
            _ => Text(
                '$v',
                maxLines: multi ? null : 1,
                overflow: multi ? TextOverflow.clip : TextOverflow.ellipsis,
                textScaler: TextScaler.noScaling,
                style: TextStyle(fontSize: multi ? 8 : (h * .6).clamp(5, 14), height: 1.2, color: Colors.black),
              ),
          },
        ),
      ),
    );
  }
}

class _TextDialog extends StatefulWidget {
  const _TextDialog({required this.t, required this.field, required this.value});
  final Strings t;
  final FormFieldInfo field;
  final String value;
  @override
  State<_TextDialog> createState() => _TextDialogState();
}

class _TextDialogState extends State<_TextDialog> {
  late final _c = TextEditingController(text: widget.value);

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final multi = widget.field.kind == FormKind.multiline;
    return AlertDialog(
      title: Text(widget.field.name, maxLines: 2, overflow: TextOverflow.ellipsis),
      content: TextField(
        controller: _c,
        autofocus: true,
        minLines: multi ? 3 : 1,
        maxLines: multi ? 8 : 1,
        maxLength: widget.field.maxLength > 0 ? widget.field.maxLength : null,
        onSubmitted: multi ? null : (s) => Navigator.pop(context, s),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(widget.t('common.cancel'))),
        FilledButton(onPressed: () => Navigator.pop(context, _c.text), child: Text(widget.t('common.done'))),
      ],
    );
  }
}
