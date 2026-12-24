import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../core/i18n.dart';
import '../../engines/image.dart' as image;
import '../../engines/pdftools.dart';
import '../../engines/text_image.dart';
import '../../engines/types.dart';
import '../../ui/theme.dart';
import '../../ui/widgets.dart';
import 'page_stage.dart';

enum _Tool { highlight, text, stamp, logo }

const _ink = [Color(0xFF111827), Color(0xFF1D4ED8), Color(0xFFC81E1E), Color(0xFF15803D)];
const _marker = [Color(0xFFFFE14D), Color(0xFF86EFAC), Color(0xFF93C5FD), Color(0xFFF9A8D4)];
const _stamps = ['paid', 'certified', 'approved', 'draft', 'confidential'];

/// Annoter : surligner en glissant, poser du texte, un tampon ou un logo d'un toucher, puis déplacer.
class AnnotatePanel extends StatefulWidget {
  const AnnotatePanel({super.key, required this.file, required this.t, required this.onChanged});
  final InFile file;
  final Strings t;
  final ValueChanged<List<Mark>> onChanged;
  @override
  State<AnnotatePanel> createState() => _AnnotatePanelState();
}

class _AnnotatePanelState extends State<AnnotatePanel> {
  final _marks = <Mark>[];
  _Tool _tool = _Tool.highlight;
  int _page = 0, _nextId = 1;
  int? _selected;
  Color _inkColor = _ink.first, _hiColor = _marker.first;
  late final _stamp = TextEditingController(text: t('annot.stamp.paid'));
  ({Uint8List png, double aspect})? _logo;
  bool _busy = false;
  // Geste en cours : tracé d'un surlignage depuis _start, ou déplacement d'un élément.
  bool _drawing = false;
  Offset _start = Offset.zero, _grab = Offset.zero;
  // Réglages figés pendant le geste : sinon ils changent de hauteur et la page glisse sous le doigt.
  bool _touching = false;
  int? _panel;

  Strings get t => widget.t;
  Mark? get _current => _marks.where((m) => m.id == _selected).firstOrNull;

  @override
  void dispose() {
    _stamp.dispose();
    super.dispose();
  }

  void _emit() => widget.onChanged([..._marks]);

  void _patch(int id, Mark Function(Mark) f) {
    final i = _marks.indexWhere((m) => m.id == id);
    if (i < 0) return;
    setState(() => _marks[i] = f(_marks[i]));
    _emit();
  }

  void _addMark(Mark m) {
    setState(() {
      _marks.add(m);
      _selected = m.id;
    });
    _emit();
  }

  void _remove(int id) {
    setState(() {
      _marks.removeWhere((m) => m.id == id);
      _selected = null;
    });
    _emit();
  }

  bool _visible(Mark m) => m.page == _page || (m.type == MarkType.image && m.allPages);

  TextStyle _style(Mark m, double k) => TextStyle(fontFamily: 'Inter', fontSize: m.size * k, height: 1.25, color: m.color);

  /// Cadre à l'écran ; la taille du texte suit la page, l'aperçu a donc les proportions du résultat.
  Rect _rect(Mark m, Size s, double widthPt) {
    if (m.type != MarkType.text) {
      final w = m.box.width * s.width;
      return Rect.fromLTWH(m.box.left * s.width, m.box.top * s.height, w, m.type == MarkType.image ? w / m.aspect : m.box.height * s.height);
    }
    final text = m.text.isEmpty ? t('annot.yourText') : m.text;
    final tp = TextPainter(text: TextSpan(text: text, style: _style(m, s.width / widthPt)), textDirection: directionOf(text))..layout();
    final r = Offset(m.box.left * s.width, m.box.top * s.height) & tp.size;
    tp.dispose();
    return r;
  }

  Mark? _hit(Offset p, Size s, double widthPt) => _marks.reversed.where((m) => _visible(m) && _rect(m, s, widthPt).inflate(10).contains(p)).firstOrNull;

  void _down(Offset p, Size s, double widthPt) {
    final m = _hit(p, s, widthPt);
    _start = p;
    _touching = true;
    _panel = _selected;
    if (m != null) {
      _drawing = false;
      _grab = p - _rect(m, s, widthPt).topLeft;
      setState(() => _selected = m.id);
      return;
    }
    _drawing = true;
    _addMark(Mark(id: _nextId++, type: MarkType.highlight, page: _page, box: Offset(p.dx / s.width, p.dy / s.height) & Size.zero, color: _hiColor));
  }

  void _move(Offset p, Size s, double widthPt) {
    final m = _current;
    if (m == null) return;
    if (_drawing) {
      final a = Offset(p.dx.clamp(0, s.width), p.dy.clamp(0, s.height));
      final r = Rect.fromPoints(_start, a);
      return _patch(m.id, (m) => m.copyWith(box: Rect.fromLTWH(r.left / s.width, r.top / s.height, r.width / s.width, r.height / s.height)));
    }
    final r = _rect(m, s, widthPt), o = p - _grab;
    final x = o.dx.clamp(0.0, (s.width - r.width).clamp(0.0, s.width)), y = o.dy.clamp(0.0, (s.height - r.height).clamp(0.0, s.height));
    _patch(m.id, (m) => m.copyWith(box: Offset(x / s.width, y / s.height) & m.box.size));
  }

  void _up() {
    final m = _current;
    if (_drawing && m != null && (m.box.width < 0.008 || m.box.height < 0.004)) _remove(m.id);
    _drawing = false;
    if (_touching) setState(() => _touching = false);
  }

  Future<void> _tap(Offset p, Size s) async {
    // Un élément est déjà sélectionné : toucher à côté le désélectionne, sans en poser un autre.
    if (_selected != null) return setState(() => _selected = null);
    final x = p.dx / s.width, y = p.dy / s.height;
    if (_tool == _Tool.text) {
      return _addMark(Mark(id: _nextId++, type: MarkType.text, page: _page, box: Rect.fromLTWH(x.clamp(0, .95), y.clamp(0, .97), .3, .05), color: _inkColor));
    }
    final page = _page;
    var im = _logo;
    if (_tool == _Tool.stamp) {
      if (_stamp.text.trim().isEmpty) return;
      im = await stampPng(_stamp.text, _inkColor == _ink.first ? _ink[2] : _inkColor);
      if (!mounted) return;
    }
    if (im == null) return toast(context, t('errors.no_image'));
    const w = .28;
    final h = w / im.aspect * s.width / s.height;
    _addMark(Mark(id: _nextId++, type: MarkType.image, page: page, png: im.png, aspect: im.aspect,
        box: Rect.fromLTWH((x - w / 2).clamp(0, 1 - w), (y - h / 2).clamp(0, (1 - h).clamp(0, 1)), w, h)));
  }

  Future<void> _pickLogo() async {
    final f = await pickFiles(multiple: false);
    if (f.isEmpty || !mounted) return;
    setState(() => _busy = true);
    try {
      final l = await image.logoPng(f.first);
      if (mounted) setState(() => _logo = l);
    } on Object {
      if (mounted) toast(context, t('errors.unsupported'));
    }
    if (mounted) setState(() => _busy = false);
  }

  Widget _swatches(List<Color> list, Color value, ValueChanged<Color> on) => Wrap(spacing: 10, children: [
        for (final c in list)
          Semantics(
            button: true,
            selected: c == value,
            label: t('annot.color'),
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: () => on(c),
              child: Container(
                width: 36, height: 36,
                decoration: BoxDecoration(color: c, shape: BoxShape.circle, border: Border.all(color: c == value ? context.pal.primary : context.pal.outline, width: c == value ? 3 : 1)),
              ),
            ),
          ),
      ]);

  Widget _slider(String label, double min, double max, double value, ValueChanged<double> on) => Row(children: [
        SizedBox(width: 84, child: Text(label, style: Theme.of(context).textTheme.labelLarge)),
        Expanded(child: Slider(min: min, max: max, value: value.clamp(min, max), onChanged: on)),
      ]);

  /// Ligne « Retirer », de même hauteur quand rien n'est sélectionné.
  Widget _removeRow([Mark? m]) => SizedBox(
        height: 48,
        child: m == null
            ? null
            : Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton.icon(onPressed: () => _remove(m.id), icon: const Icon(Icons.delete_outline_rounded), label: Text(t('common.remove'))),
              ),
      );

  List<Widget> _controls() {
    final id = _touching ? _panel : _selected;
    final m = _marks.where((m) => m.id == id).firstOrNull;
    if (m != null) {
      return [
        if (m.type == MarkType.highlight)
          _swatches(_marker, m.color, (c) {
            _hiColor = c;
            _patch(m.id, (m) => m.copyWith(color: c));
          }),
        if (m.type == MarkType.text) ...[
          TextFormField(
            key: ValueKey(m.id),
            initialValue: m.text,
            autofocus: m.text.isEmpty,
            minLines: 1,
            maxLines: 5,
            decoration: InputDecoration(labelText: t('annot.yourText')),
            onChanged: (s) => _patch(m.id, (m) => m.copyWith(text: s)),
          ),
          const SizedBox(height: 12),
          _swatches(_ink, m.color, (c) {
            _inkColor = c;
            _patch(m.id, (m) => m.copyWith(color: c));
          }),
          _slider(t('opt.size'), 8, 48, m.size, (v) => _patch(m.id, (m) => m.copyWith(size: v.roundToDouble()))),
        ],
        if (m.type == MarkType.image) ...[
          _slider(t('opt.size'), .05, 1, m.box.width, (w) => _patch(m.id, (m) => m.copyWith(box: Rect.fromLTWH(m.box.left.clamp(0, 1 - w), m.box.top, w, m.box.height * w / m.box.width)))),
          _slider(t('opt.opacity'), .1, 1, m.opacity, (v) => _patch(m.id, (m) => m.copyWith(opacity: v))),
          SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(t('annot.allPages')), value: m.allPages, onChanged: (v) => _patch(m.id, (m) => m.copyWith(allPages: v))),
        ],
        _removeRow(m),
      ];
    }
    return switch (_tool) {
      _Tool.highlight => [_swatches(_marker, _hiColor, (c) => setState(() => _hiColor = c)), _removeRow()],
      _Tool.text => [_swatches(_ink, _inkColor, (c) => setState(() => _inkColor = c))],
      _Tool.stamp => [
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final s in _stamps)
              ChoiceChip(label: Text(t('annot.stamp.$s')), selected: _stamp.text == t('annot.stamp.$s'), showCheckmark: false, onSelected: (_) => setState(() => _stamp.text = t('annot.stamp.$s'))),
          ]),
          const SizedBox(height: 12),
          TextField(controller: _stamp, maxLength: 40, decoration: InputDecoration(labelText: t('annot.stampText'), counterText: ''), onChanged: (_) => setState(() {})),
        ],
      _Tool.logo => [LogoPicker(t: t, png: _logo?.png, busy: _busy, onPick: _pickLogo)],
    };
  }

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    const icons = {_Tool.highlight: Icons.border_color_rounded, _Tool.text: Icons.text_fields_rounded, _Tool.stamp: Icons.approval_rounded, _Tool.logo: Icons.image_rounded};
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final k in _Tool.values)
          ChoiceChip(
            avatar: Icon(icons[k], size: 18),
            label: Text(t('annot.${k.name}')),
            selected: _tool == k,
            showCheckmark: false,
            onSelected: (_) => setState(() {
              _tool = k;
              _selected = null;
            }),
          ),
      ]),
      const SizedBox(height: 12),
      ..._controls(),
      const SizedBox(height: 8),
      Text(t(_tool == _Tool.highlight ? 'annot.hintDrag' : 'annot.hintTap'), style: tt.bodySmall),
      const SizedBox(height: 8),
      PageStage(
        file: widget.file,
        t: t,
        page: _page,
        onPage: (n) => setState(() {
          _page = n;
          _selected = null;
        }),
        overlay: (context, size, widthPt) => DrawArea(
          wants: (o) => _tool == _Tool.highlight || _hit(o, size, widthPt) != null,
          onDown: (o) => _down(o, size, widthPt),
          onMove: (o) => _move(o, size, widthPt),
          onUp: _up,
          onTap: (o) => _tap(o, size),
          child: Stack(children: [
            // Même ordre que dans le PDF : le surlignage reste sous le texte et les tampons.
            for (final m in [..._marks.where((m) => m.type == MarkType.highlight), ..._marks.where((m) => m.type != MarkType.highlight)])
              if (_visible(m)) _view(m, _rect(m, size, widthPt), size.width / widthPt, p.primary),
          ]),
        ),
      ),
    ]);
  }

  Widget _view(Mark m, Rect r, double k, Color ring) {
    final text = m.text.isEmpty ? t('annot.yourText') : m.text;
    return Positioned.fromRect(
      rect: r,
      child: Container(
        foregroundDecoration: m.id == _selected ? BoxDecoration(border: Border.all(color: ring, width: 1.5)) : null,
        child: switch (m.type) {
          MarkType.highlight => ColoredBox(color: m.color.withValues(alpha: .45)),
          MarkType.text => OverflowBox(alignment: Alignment.topLeft, maxWidth: double.infinity, maxHeight: double.infinity, child: Text(text, style: _style(m, k), softWrap: false, textDirection: directionOf(text), textScaler: TextScaler.noScaling)),
          MarkType.image => Opacity(opacity: m.opacity, child: Image.memory(m.png!, fit: BoxFit.fill, gaplessPlayback: true)),
        },
      ),
    );
  }
}

/// Bouton de choix d'un logo, avec son aperçu.
class LogoPicker extends StatelessWidget {
  const LogoPicker({super.key, required this.t, required this.png, required this.onPick, this.busy = false});
  final Strings t;
  final Uint8List? png;
  final VoidCallback onPick;
  final bool busy;
  @override
  Widget build(BuildContext context) => Row(children: [
        OutlinedButton.icon(
          onPressed: busy ? null : onPick,
          icon: busy ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_photo_alternate_rounded),
          label: Text(t('annot.logo')),
        ),
        const SizedBox(width: 14),
        if (png != null) Flexible(child: Image.memory(png!, height: 52, fit: BoxFit.contain)),
      ]);
}
