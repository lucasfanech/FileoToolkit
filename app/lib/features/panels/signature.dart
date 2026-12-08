// ignore_for_file: deprecated_member_use
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:pdfrx/pdfrx.dart';

import '../../core/i18n.dart';
import '../../engines/types.dart';
import '../../ui/theme.dart';
import '../../ui/widgets.dart';

typedef Placement = ({int page, double x, double y, double w, double aspect});

/// Signature dessinée, tapée ou importée, puis placée sur une page.
class SignaturePanel extends StatefulWidget {
  const SignaturePanel({super.key, required this.file, required this.t, required this.onChanged});
  final InFile file;
  final Strings t;
  /// (png, placement, date) ; png null tant qu'il n'y a pas de signature.
  final void Function(Uint8List? png, Placement place, String? date) onChanged;
  @override
  State<SignaturePanel> createState() => _SignaturePanelState();
}

class _SignaturePanelState extends State<SignaturePanel> {
  String _mode = 'draw';
  final _strokes = <List<Offset>>[];
  final _name = TextEditingController();
  Uint8List? _png;
  double _aspect = 3;
  int _page = 0;
  double _x = .55, _y = .78, _w = .3;
  bool _date = false;
  static const _padSize = Size(600, 200);

  Strings get t => widget.t;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _emit() {
    final now = DateTime.now();
    final date = _date ? '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}' : null;
    widget.onChanged(_png, (page: _page, x: _x, y: _y, w: _w, aspect: _aspect), date);
  }

  /// Rend la signature en PNG transparent, recadré sur le tracé.
  Future<void> _render() async {
    final rec = ui.PictureRecorder();
    final c = Canvas(rec);
    Rect bounds;
    if (_mode == 'type') {
      final text = _name.text.trim();
      if (text.isEmpty) {
        setState(() => _png = null);
        return _emit();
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
        setState(() => _png = null);
        return _emit();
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
    setState(() {
      _png = bd!.buffer.asUint8List();
      _aspect = bounds.width / bounds.height;
    });
    _emit();
  }

  Future<void> _import() async {
    final f = await pickFiles(multiple: false);
    if (f.isEmpty) return;
    final bytes = await File(f.first.file.path).readAsBytes();
    final codec = await ui.instantiateImageCodec(bytes);
    final frame = await codec.getNextFrame();
    final bd = await frame.image.toByteData(format: ui.ImageByteFormat.png);
    setState(() {
      _png = bd!.buffer.asUint8List();
      _aspect = frame.image.width / frame.image.height;
    });
    _emit();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(t('sign.title'), style: tt.titleMedium),
      const SizedBox(height: 10),
      SegmentedButton<String>(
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
          aspectRatio: _padSize.width / _padSize.height,
          child: Container(
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: p.outline)),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: GestureDetector(
                onPanStart: (d) => setState(() => _strokes.add([d.localPosition])),
                onPanUpdate: (d) => setState(() => _strokes.last.add(d.localPosition)),
                onPanEnd: (_) => _render(),
                child: CustomPaint(painter: _InkPainter(_strokes), size: Size.infinite),
              ),
            ),
          ),
        ),
      if (_mode == 'type')
        TextField(controller: _name, decoration: InputDecoration(labelText: t('sign.typeHere')), onChanged: (_) => _render()),
      if (_mode == 'import' && _png != null) Image.memory(_png!, height: 90),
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
      const SizedBox(height: 16),
      Text(t('sign.place'), style: tt.labelLarge),
      const SizedBox(height: 8),
      PdfDocumentViewBuilder.file(
        widget.file.file.path,
        builder: (context, doc) {
          if (doc == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
          final n = doc.pages.length;
          final page = doc.pages[_page.clamp(0, n - 1)];
          return Column(children: [
            if (n > 1)
              Row(children: [
                Text(t('sign.page'), style: tt.labelLarge),
                Expanded(
                  child: Slider(
                    value: _page.toDouble(), min: 0, max: (n - 1).toDouble(), divisions: n - 1, label: '${_page + 1}',
                    onChanged: (v) => setState(() => _page = v.round()),
                    onChangeEnd: (_) => _emit(),
                  ),
                ),
                Text('${_page + 1}/$n'),
              ]),
            AspectRatio(
              aspectRatio: page.width / page.height,
              child: LayoutBuilder(builder: (context, box) {
                final w = box.maxWidth, h = box.maxHeight;
                final sw = _w * w, sh = sw / _aspect;
                return GestureDetector(
                  onTapDown: (d) {
                    setState(() {
                      _x = ((d.localPosition.dx - sw / 2) / w).clamp(0, 1 - _w);
                      _y = ((d.localPosition.dy - sh / 2) / h).clamp(0, 1 - sh / h);
                    });
                    _emit();
                  },
                  child: Container(
                    decoration: BoxDecoration(border: Border.all(color: p.outline), color: Colors.white),
                    child: Stack(children: [
                      Positioned.fill(child: PdfPageView(key: ValueKey(_page), document: doc, pageNumber: _page + 1, maximumDpi: 100)),
                      if (_png != null)
                        Positioned(
                          left: _x * w, top: _y * h, width: sw, height: sh,
                          child: GestureDetector(
                            onPanUpdate: (d) => setState(() {
                              _x = (_x + d.delta.dx / w).clamp(0, 1 - _w);
                              _y = (_y + d.delta.dy / h).clamp(0, 1 - sh / h);
                            }),
                            onPanEnd: (_) => _emit(),
                            child: Container(
                              decoration: BoxDecoration(border: Border.all(color: p.primary, width: 1.5)),
                              child: Image.memory(_png!, fit: BoxFit.contain),
                            ),
                          ),
                        ),
                    ]),
                  ),
                );
              }),
            ),
          ]);
        },
      ),
      const SizedBox(height: 8),
      Row(children: [
        Text(t('sign.size'), style: tt.labelLarge),
        Expanded(child: Slider(value: _w, min: .1, max: .8, onChanged: (v) => setState(() => _w = v), onChangeEnd: (_) => _emit())),
      ]),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        value: _date,
        onChanged: (v) {
          setState(() => _date = v ?? false);
          _emit();
        },
        title: Text(t('sign.date')),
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
