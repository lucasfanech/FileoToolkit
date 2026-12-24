// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';

import '../../core/i18n.dart';
import '../../engines/image.dart' as image;
import '../../engines/pdf.dart' show Initials;
import '../../engines/types.dart';
import '../../ui/theme.dart';
import '../../ui/widgets.dart';
import 'page_stage.dart';

typedef Placement = ({int page, double x, double y, double w, double aspect});
typedef Drawn = ({Uint8List png, double aspect});

/// Signatures gardées sur l'appareil, dans le dossier privé de l'app. Rien n'est envoyé.
class SavedSignatures {
  static const max = 6;

  static Future<Directory> _dir() async => Directory('${(await getApplicationSupportDirectory()).path}/signatures').create(recursive: true);

  static Future<List<({File file, Drawn drawn})>> load() async {
    final files = (await _dir()).listSync().whereType<File>().where((f) => f.path.endsWith('.png')).toList()..sort((a, b) => b.path.compareTo(a.path));
    return [
      for (final f in files)
        if (await _read(f) case final d?) (file: f, drawn: d),
    ];
  }

  static Future<Drawn?> _read(File f) async {
    try {
      final png = await f.readAsBytes();
      final im = (await (await ui.instantiateImageCodec(png)).getNextFrame()).image;
      return (png: png, aspect: im.width / im.height);
    } on Object {
      return null;
    }
  }

  static Future<void> add(Drawn d) async {
    await File('${(await _dir()).path}/${DateTime.now().millisecondsSinceEpoch}.png').writeAsBytes(d.png);
    for (final x in (await load()).skip(max)) {
      await x.file.delete();
    }
  }
}

/// Signature dessinée, tapée, importée ou reprise, puis placée sur une page ; paraphe en option sur les autres pages.
class SignaturePanel extends StatefulWidget {
  const SignaturePanel({super.key, required this.file, required this.t, required this.onChanged});
  final InFile file;
  final Strings t;
  /// png null tant qu'il n'y a pas de signature.
  final void Function(Uint8List? png, Placement place, String? date, Initials? initials) onChanged;
  @override
  State<SignaturePanel> createState() => _SignaturePanelState();
}

class _SignaturePanelState extends State<SignaturePanel> {
  Drawn? _sign, _initials;
  int _page = 0;
  double _x = .55, _y = .78, _w = .3;
  bool _date = false, _withInitials = false;
  String _corner = 'bottom-right';
  Offset _grab = Offset.zero;
  List<({File file, Drawn drawn})> _saved = const [];

  Strings get t => widget.t;

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  Future<void> _reload() async {
    final s = await SavedSignatures.load();
    if (mounted) setState(() => _saved = s);
  }

  void _update(VoidCallback f) {
    setState(f);
    final now = DateTime.now();
    final date = _date ? '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}' : null;
    final s = _sign, i = _initials;
    widget.onChanged(s?.png, (page: _page, x: _x, y: _y, w: _w, aspect: s?.aspect ?? 3), date,
        _withInitials && i != null ? (png: i.png, aspect: i.aspect, corner: _corner) : null);
  }

  Widget _savedRow(ValueChanged<Drawn> pick) {
    if (_saved.isEmpty) return const SizedBox.shrink();
    final p = context.pal;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(t('sign.saved'), style: Theme.of(context).textTheme.labelLarge),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 10, children: [
        for (final (i, s) in _saved.indexed)
          Row(mainAxisSize: MainAxisSize.min, children: [
            Semantics(
              button: true,
              label: '${t('sign.saved')} ${i + 1}',
              child: InkWell(
                onTap: () => pick(s.drawn),
                child: Container(
                  height: 56,
                  constraints: const BoxConstraints(maxWidth: 130),
                  padding: const EdgeInsets.all(6),
                  decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: p.outline)),
                  child: Image.memory(s.drawn.png, fit: BoxFit.contain),
                ),
              ),
            ),
            IconButton(
              tooltip: t('common.remove'),
              visualDensity: VisualDensity.compact,
              icon: const Icon(Icons.close_rounded, size: 18),
              onPressed: () async {
                await s.file.delete();
                await _reload();
              },
            ),
          ]),
      ]),
      const SizedBox(height: 12),
    ]);
  }

  Widget _keep(Drawn? d) => d == null || _saved.any((s) => identical(s.drawn.png, d.png))
      ? const SizedBox.shrink()
      : Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton.icon(
            onPressed: () async {
              await SavedSignatures.add(d);
              await _reload();
            },
            icon: const Icon(Icons.bookmark_add_outlined),
            label: Text(t('sign.save')),
          ),
        );

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final s = _sign;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(t('sign.title'), style: tt.titleMedium),
      const SizedBox(height: 10),
      _savedRow((d) => _update(() => _sign = d)),
      SignaturePad(t: t, onChanged: (d) => _update(() => _sign = d)),
      _keep(s),
      const SizedBox(height: 16),
      Text(t('sign.place'), style: tt.labelLarge),
      const SizedBox(height: 8),
      PageStage(
        file: widget.file,
        t: t,
        page: _page,
        onPage: (n) => _update(() => _page = n),
        overlay: (context, size, _) {
          if (s == null) return const SizedBox.shrink();
          final w = _w * size.width, h = w / s.aspect;
          final r = Rect.fromLTWH(_x * size.width, _y * size.height, w, h);
          void moveTo(Offset o) => _update(() {
                _x = (o.dx / size.width).clamp(0, 1 - _w);
                _y = (o.dy / size.height).clamp(0, (1 - h / size.height).clamp(0, 1));
              });
          return DrawArea(
            wants: (o) => r.inflate(12).contains(o),
            onDown: (o) => _grab = o - r.topLeft,
            onMove: (o) => moveTo(o - _grab),
            onTap: (o) => moveTo(o - Offset(w / 2, h / 2)),
            child: Stack(children: [
              Positioned.fromRect(
                rect: r,
                child: Container(decoration: BoxDecoration(border: Border.all(color: p.primary, width: 1.5)), child: Image.memory(s.png, fit: BoxFit.contain, gaplessPlayback: true)),
              ),
            ]),
          );
        },
      ),
      const SizedBox(height: 8),
      Row(children: [
        Text(t('sign.size'), style: tt.labelLarge),
        Expanded(
          child: Slider(
            value: _w, min: .1, max: .8,
            onChanged: (v) => _update(() {
              _w = v;
              _x = _x.clamp(0, 1 - v);
            }),
          ),
        ),
      ]),
      CheckboxListTile(contentPadding: EdgeInsets.zero, value: _date, onChanged: (v) => _update(() => _date = v ?? false), title: Text(t('sign.date'))),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        value: _withInitials,
        onChanged: (v) => _update(() => _withInitials = v ?? false),
        title: Text(t('sign.initials')),
        subtitle: Text(t('sign.initialsHint')),
      ),
      if (_withInitials) ...[
        const SizedBox(height: 8),
        Text(t('sign.yourInitials'), style: tt.titleMedium),
        const SizedBox(height: 10),
        _savedRow((d) => _update(() => _initials = d)),
        SignaturePad(t: t, onChanged: (d) => _update(() => _initials = d)),
        if (_initials != null) Padding(padding: const EdgeInsets.only(top: 10), child: Image.memory(_initials!.png, height: 48, gaplessPlayback: true)),
        _keep(_initials),
        const SizedBox(height: 10),
        Text(t('opt.position'), style: tt.labelLarge),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final c in const ['bottom-left', 'bottom-center', 'bottom-right'])
            ChoiceChip(label: Text(t('optv.position.$c')), selected: _corner == c, showCheckmark: false, onSelected: (_) => _update(() => _corner = c)),
        ]),
      ],
    ]);
  }
}

/// Zone de saisie d'une signature ou d'un paraphe : tracé au doigt, nom tapé ou image importée.
class SignaturePad extends StatefulWidget {
  const SignaturePad({super.key, required this.t, required this.onChanged});
  final Strings t;
  final ValueChanged<Drawn?> onChanged;
  @override
  State<SignaturePad> createState() => _SignaturePadState();
}

class _SignaturePadState extends State<SignaturePad> {
  String _mode = 'draw';
  final _strokes = <List<Offset>>[];
  final _name = TextEditingController();
  Uint8List? _imported;

  Strings get t => widget.t;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  /// Rend la signature en PNG transparent, recadré sur le tracé.
  Future<void> _render() async {
    final rec = ui.PictureRecorder();
    final c = Canvas(rec);
    Rect bounds;
    if (_mode == 'type') {
      final text = _name.text.trim();
      if (text.isEmpty) {
        return widget.onChanged(null);
      }
      final tp = TextPainter(
        text: TextSpan(text: text, style: const TextStyle(fontFamily: display, fontSize: 96, fontStyle: FontStyle.italic, fontWeight: FontWeight.w600, color: Color(0xFF14286E))),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(c, const Offset(12, 12));
      bounds = Rect.fromLTWH(0, 0, tp.width + 24, tp.height + 24);
    } else {
      final pts = _strokes.expand((s) => s).toList();
      if (pts.isEmpty) {
        return widget.onChanged(null);
      }
      const scale = 2.0;
      var minX = pts.first.dx, minY = pts.first.dy, maxX = minX, maxY = minY;
      for (final p in pts) {
        if (p.dx < minX) minX = p.dx;
        if (p.dy < minY) minY = p.dy;
        if (p.dx > maxX) maxX = p.dx;
        if (p.dy > maxY) maxY = p.dy;
      }
      c.translate((-minX + 8) * scale, (-minY + 8) * scale);
      c.scale(scale);
      final paint = Paint()
        ..color = const Color(0xFF14286E)
        ..strokeWidth = 3
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round
        ..style = PaintingStyle.stroke;
      for (final s in _strokes) {
        if (s.length == 1) {
          c.drawCircle(s.first, 1.5, paint..style = PaintingStyle.fill);
          paint.style = PaintingStyle.stroke;
        }
        final path = Path()..moveTo(s.first.dx, s.first.dy);
        for (final p in s.skip(1)) {
          path.lineTo(p.dx, p.dy);
        }
        c.drawPath(path, paint);
      }
      bounds = Rect.fromLTWH(0, 0, (maxX - minX + 16) * scale, (maxY - minY + 16) * scale);
    }
    final im = await rec.endRecording().toImage(bounds.width.ceil(), bounds.height.ceil());
    final bd = await im.toByteData(format: ui.ImageByteFormat.png);
    if (mounted) widget.onChanged((png: bd!.buffer.asUint8List(), aspect: bounds.width / bounds.height));
  }

  Future<void> _import() async {
    final f = await pickFiles(multiple: false);
    if (f.isEmpty) return;
    try {
      final d = await image.logoPng(f.first);
      if (!mounted) return;
      setState(() => _imported = d.png);
      widget.onChanged(d);
    } on Object {
      if (mounted) toast(context, t('errors.unsupported'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SegmentedButton<String>(
        showSelectedIcon: false,
        segments: [
          ButtonSegment(value: 'draw', label: Text(t('sign.draw')), icon: const Icon(Icons.draw_rounded)),
          ButtonSegment(value: 'type', label: Text(t('sign.type')), icon: const Icon(Icons.keyboard_rounded)),
          ButtonSegment(value: 'import', label: Text(t('sign.import')), icon: const Icon(Icons.image_rounded)),
        ],
        selected: {_mode},
        onSelectionChanged: (s) {
          setState(() => _mode = s.first);
          if (_mode == 'import') {
            _import();
          } else {
            _render();
          }
        },
      ),
      const SizedBox(height: 12),
      if (_mode == 'draw')
        AspectRatio(
          aspectRatio: 3,
          child: Container(
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: p.outline)),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: DrawArea(
                wants: (_) => true,
                onDown: (o) => setState(() => _strokes.add([o])),
                onMove: (o) => setState(() => _strokes.last.add(o)),
                onUp: _render,
                child: CustomPaint(painter: _InkPainter(_strokes), size: Size.infinite),
              ),
            ),
          ),
        ),
      if (_mode == 'type')
        TextField(controller: _name, decoration: InputDecoration(labelText: t('sign.typeHere')), onChanged: (_) => _render()),
      if (_mode == 'import' && _imported != null) Image.memory(_imported!, height: 90),
      if (_mode == 'draw')
        Align(
          alignment: AlignmentDirectional.centerEnd,
          child: TextButton.icon(
            onPressed: () {
              setState(_strokes.clear);
              _render();
            },
            icon: const Icon(Icons.refresh_rounded),
            label: Text(t('sign.clear')),
          ),
        ),
    ]);
  }
}

class _InkPainter extends CustomPainter {
  _InkPainter(this.strokes);
  final List<List<Offset>> strokes;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = const Color(0xFF14286E)
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;
    for (final s in strokes) {
      if (s.isEmpty) continue;
      final path = Path()..moveTo(s.first.dx, s.first.dy);
      for (final p in s.skip(1)) {
        path.lineTo(p.dx, p.dy);
      }
      canvas.drawPath(path, paint);
    }
  }

  @override
  bool shouldRepaint(_InkPainter old) => true;
}
