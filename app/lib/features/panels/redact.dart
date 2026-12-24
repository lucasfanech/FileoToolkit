import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../core/i18n.dart';
import '../../engines/image.dart' as image;
import '../../engines/types.dart';
import '../../ui/theme.dart';
import '../../ui/widgets.dart';
import 'page_stage.dart';

/// Zones à masquer, tracées sur l'image.
class RedactPanel extends StatefulWidget {
  const RedactPanel({super.key, required this.file, required this.t, required this.effect, required this.onChanged});
  final InFile file;
  final Strings t;
  final String effect;
  /// Zones en fraction de l'image.
  final ValueChanged<List<Rect>> onChanged;
  @override
  State<RedactPanel> createState() => _RedactPanelState();
}

class _RedactPanelState extends State<RedactPanel> {
  static const _close = 26.0;
  final _zones = <Rect>[];
  ({Uint8List jpg, double aspect})? _image;
  Object? _error;
  Offset? _from;
  Rect? _draft;

  Strings get t => widget.t;

  @override
  void initState() {
    super.initState();
    image.preview(widget.file).then((x) {
      if (mounted) setState(() => _image = x);
    }).catchError((Object e) {
      if (mounted) setState(() => _error = e is ToolError ? e : ToolError('unprocessable_file'));
    });
  }

  void _update(VoidCallback f) {
    setState(f);
    widget.onChanged([..._zones]);
  }

  static Rect _px(Rect z, Size s) => Rect.fromLTWH(z.left * s.width, z.top * s.height, z.width * s.width, z.height * s.height);
  static Rect _button(Rect r) => Rect.fromLTWH(r.right - _close, r.top, _close, _close);

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final im = _image, err = _error;
    if (err != null) return Text(errorText(t, err), style: TextStyle(color: p.dangerInk));
    if (im == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
    final fill = widget.effect == 'black' ? Colors.black : Colors.white.withValues(alpha: .72);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // Hauteur fixe : l'image ne doit pas bouger sous le doigt quand le bouton apparaît.
      SizedBox(
        height: 48,
        child: Row(children: [
          Expanded(child: Text(t('redact.hint'), style: tt.bodySmall)),
          if (_zones.isNotEmpty) TextButton(onPressed: () => _update(_zones.clear), child: Text(t('sign.clear'))),
        ]),
      ),
      const SizedBox(height: 8),
      Center(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .6),
          child: AspectRatio(
            aspectRatio: im.aspect,
            child: LayoutBuilder(builder: (context, box) {
              final s = box.biggest;
              Offset inside(Offset o) => Offset((o.dx / s.width).clamp(0, 1), (o.dy / s.height).clamp(0, 1));
              return DrawArea(
                wants: (_) => true,
                onDown: (o) {
                  final hit = _zones.lastIndexWhere((z) => _button(_px(z, s)).inflate(8).contains(o));
                  if (hit >= 0) return _update(() => _zones.removeAt(hit));
                  _from = inside(o);
                },
                onMove: (o) {
                  if (_from != null) setState(() => _draft = Rect.fromPoints(_from!, inside(o)));
                },
                onUp: () => _update(() {
                  final d = _draft;
                  if (d != null && d.width > .005 && d.height > .005) _zones.add(d);
                  _from = _draft = null;
                }),
                child: Stack(children: [
                  Positioned.fill(child: Image.memory(im.jpg, fit: BoxFit.fill, gaplessPlayback: true)),
                  for (final z in [..._zones, ?_draft])
                    Positioned.fromRect(
                      rect: _px(z, s),
                      child: Container(decoration: BoxDecoration(color: fill, border: Border.all(color: p.primary, width: 2))),
                    ),
                  for (final z in _zones)
                    Positioned.fromRect(
                      rect: _button(_px(z, s)),
                      child: ColoredBox(color: p.primary, child: Icon(Icons.close_rounded, size: 18, color: p.onPrimary, semanticLabel: t('common.remove'))),
                    ),
                ]),
              );
            }),
          ),
        ),
      ),
    ]);
  }
}
