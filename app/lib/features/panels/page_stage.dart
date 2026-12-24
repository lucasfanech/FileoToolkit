import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:pdfrx/pdfrx.dart';

import '../../core/i18n.dart';
import '../../engines/types.dart';
import '../../ui/theme.dart';

/// Glisser pris dès le premier contact quand [wants] l'accepte : sinon la liste défilante gagnerait le geste.
/// Ailleurs, le doigt fait défiler l'écran comme d'habitude.
class EagerPan extends PanGestureRecognizer {
  bool Function(Offset local)? wants;

  @override
  bool isPointerAllowed(PointerEvent event) => (wants?.call(event.localPosition) ?? true) && super.isPointerAllowed(event);

  @override
  void addAllowedPointer(PointerDownEvent event) {
    super.addAllowedPointer(event);
    resolve(GestureDisposition.accepted);
  }
}

/// Zone tactile : glisser là où [wants] répond oui, toucher ailleurs. Positions en pixels de la zone.
class DrawArea extends StatelessWidget {
  const DrawArea({super.key, required this.child, required this.wants, this.onDown, this.onMove, this.onUp, this.onTap});
  final Widget child;
  final bool Function(Offset) wants;
  final ValueChanged<Offset>? onDown;
  final ValueChanged<Offset>? onMove;
  final VoidCallback? onUp;
  final ValueChanged<Offset>? onTap;

  @override
  Widget build(BuildContext context) => RawGestureDetector(
        behavior: HitTestBehavior.opaque,
        gestures: {
          EagerPan: GestureRecognizerFactoryWithHandlers<EagerPan>(
            EagerPan.new,
            (r) => r
              ..wants = wants
              ..dragStartBehavior = DragStartBehavior.down
              ..onStart = ((d) => onDown?.call(d.localPosition))
              ..onUpdate = ((d) => onMove?.call(d.localPosition))
              ..onEnd = ((_) => onUp?.call())
              ..onCancel = (() => onUp?.call()),
          ),
          if (onTap != null)
            TapGestureRecognizer: GestureRecognizerFactoryWithHandlers<TapGestureRecognizer>(
              TapGestureRecognizer.new,
              (r) => r.onTapUp = ((d) => onTap!(d.localPosition)),
            ),
        },
        child: child,
      );
}

/// Une page de PDF en pleine largeur, avec navigation. [overlay] reçoit la taille affichée et la largeur
/// de la page en points, et place ses éléments en pixels.
class PageStage extends StatelessWidget {
  const PageStage({super.key, required this.file, required this.t, required this.page, required this.onPage, required this.overlay});
  final InFile file;
  final Strings t;
  final int page;
  final ValueChanged<int> onPage;
  final Widget Function(BuildContext context, Size size, double widthPt) overlay;

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    return PdfDocumentViewBuilder.file(
      file.file.path,
      builder: (context, doc) {
        if (doc == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
        final n = doc.pages.length;
        final i = page.clamp(0, n - 1);
        final pg = doc.pages[i];
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (n > 1)
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              IconButton(icon: const Icon(Icons.arrow_back_rounded), tooltip: t('common.page', {'n': i == 0 ? 1 : i}), onPressed: i == 0 ? null : () => onPage(i - 1)),
              Text('${i + 1} / $n', style: tt.labelLarge),
              IconButton(icon: const Icon(Icons.arrow_forward_rounded), tooltip: t('common.page', {'n': i >= n - 1 ? n : i + 2}), onPressed: i >= n - 1 ? null : () => onPage(i + 1)),
            ]),
          // Une page se place toujours depuis la gauche, même dans une interface en arabe.
          Directionality(
            textDirection: TextDirection.ltr,
            child: AspectRatio(
              aspectRatio: pg.width / pg.height,
              child: Container(
                foregroundDecoration: BoxDecoration(border: Border.all(color: p.outline)),
                color: Colors.white,
                child: LayoutBuilder(
                  builder: (context, box) => Stack(clipBehavior: Clip.hardEdge, children: [
                    Positioned.fill(child: PdfPageView(key: ValueKey(i), document: doc, pageNumber: i + 1, maximumDpi: 200)),
                    Positioned.fill(child: overlay(context, box.biggest, pg.width)),
                  ]),
                ),
              ),
            ),
          ),
        ]);
      },
    );
  }
}
