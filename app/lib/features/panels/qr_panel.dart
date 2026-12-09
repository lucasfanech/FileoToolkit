// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/i18n.dart';
import '../../engines/qr.dart';
import '../../ui/theme.dart';

const qrFields = <String, List<String>>{
  'url': ['url'], 'text': ['text'], 'wifi': ['ssid', 'password', 'security', 'hidden'],
  'vcard': ['firstName', 'lastName', 'phone', 'email', 'company', 'website'], 'email': ['email', 'subject', 'message'],
  'sms': ['phone', 'message'], 'phone': ['phone'], 'geo': ['lat', 'lng'], 'event': ['title', 'location', 'start', 'end'],
};

const _colors = [Color(0xFF0B2466), Color(0xFF161B26), Color(0xFF2558D9), Color(0xFFE85D3F), Color(0xFF0F5C36), Color(0xFF6E1E0D)];

class QrState {
  String type = 'url';
  final fields = <String, String>{'url': 'https://fileo.alpinecode.tech', 'security': 'WPA'};
  Color color = const Color(0xFF0B2466);
  String dots = 'rounded';
  String format = 'png';
  String get data => qrPayload(type, fields);
  QrStyle get style => QrStyle(color: color, dots: dots);
}

/// Générateur de QR code : type, contenu, style, aperçu en direct.
class QrPanel extends StatefulWidget {
  const QrPanel({super.key, required this.t, required this.state, required this.onChanged});
  final Strings t;
  final QrState state;
  final VoidCallback onChanged;
  @override
  State<QrPanel> createState() => _QrPanelState();
}

class _QrPanelState extends State<QrPanel> {
  QrState get s => widget.state;
  Strings get t => widget.t;

  void _set(VoidCallback f) {
    setState(f);
    widget.onChanged();
  }

  Widget _input(String k) {
    if (k == 'security') {
      return DropdownButtonFormField<String>(
        initialValue: s.fields['security'] ?? 'WPA',
        decoration: InputDecoration(labelText: t('qr.f.security')),
        items: const [
          DropdownMenuItem(value: 'WPA', child: Text('WPA/WPA2/WPA3')),
          DropdownMenuItem(value: 'WEP', child: Text('WEP')),
          DropdownMenuItem(value: 'nopass', child: Text('—')),
        ],
        onChanged: (v) => _set(() => s.fields['security'] = v ?? 'WPA'),
      );
    }
    if (k == 'hidden') {
      return SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(t('qr.f.hidden')),
        value: s.fields['hidden'] == 'true',
        onChanged: (v) => _set(() => s.fields['hidden'] = '$v'),
      );
    }
    final kb = switch (k) {
      'url' || 'website' => TextInputType.url,
      'email' => TextInputType.emailAddress,
      'phone' => TextInputType.phone,
      // Saisie exacte, sans translittération du clavier (ex. Gboard en hindi) ni correction.
      'ssid' || 'password' => TextInputType.visiblePassword,
      'lat' || 'lng' => const TextInputType.numberWithOptions(decimal: true, signed: true),
      'start' || 'end' => TextInputType.datetime,
      _ => k == 'text' || k == 'message' ? TextInputType.multiline : TextInputType.text,
    };
    return TextFormField(
      key: ValueKey('${s.type}.$k'),
      initialValue: s.fields[k] ?? '',
      keyboardType: kb,
      maxLines: k == 'text' || k == 'message' ? 4 : 1,
      minLines: 1,
      decoration: InputDecoration(labelText: t('qr.f.$k'), hintText: k == 'start' || k == 'end' ? '2026-12-31 18:00' : null),
      onChanged: (v) => _set(() => s.fields[k] = v),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Center(
        child: Container(
          width: 220, height: 220, padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20), border: Border.all(color: p.outline)),
          child: CustomPaint(painter: qrPainter(s.data, s.style)),
        ),
      ),
      const SizedBox(height: 16),
      Text(t('qr.content'), style: tt.titleMedium),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final ty in qrFields.keys)
          ChoiceChip(label: Text(t('qr.type.$ty')), selected: s.type == ty, showCheckmark: false, onSelected: (_) => _set(() => s.type = ty)),
      ]),
      const SizedBox(height: 14),
      for (final k in qrFields[s.type]!) Padding(padding: const EdgeInsets.only(bottom: 12), child: _input(k)),
      Text(t('qr.style'), style: tt.titleMedium),
      const SizedBox(height: 8),
      Text(t('qr.color'), style: tt.labelLarge),
      const SizedBox(height: 6),
      Wrap(spacing: 10, children: [
        for (final c in _colors)
          Semantics(
            button: true,
            selected: s.color == c,
            label: '#${(c.toARGB32() & 0xffffff).toRadixString(16)}',
            child: GestureDetector(
              onTap: () => _set(() => s.color = c),
              child: Container(
                width: 36, height: 36,
                decoration: BoxDecoration(color: c, shape: BoxShape.circle, border: Border.all(color: s.color == c ? p.primary : Colors.transparent, width: 3)),
              ),
            ),
          ),
      ]),
      const SizedBox(height: 12),
      Text(t('qr.dots'), style: tt.labelLarge),
      const SizedBox(height: 6),
      Wrap(spacing: 8, children: [
        for (final d in const ['square', 'rounded'])
          ChoiceChip(label: Text(t('qr.dots.$d')), selected: s.dots == d, showCheckmark: false, onSelected: (_) => _set(() => s.dots = d)),
      ]),
      const SizedBox(height: 12),
      Text(t('qr.export'), style: tt.labelLarge),
      const SizedBox(height: 6),
      Wrap(spacing: 8, children: [
        for (final f in const ['png', 'svg', 'pdf'])
          ChoiceChip(label: Text(f.toUpperCase()), selected: s.format == f, showCheckmark: false, onSelected: (_) => _set(() => s.format = f)),
      ]),
    ]);
  }
}

/// Lecture d'un QR code avec la caméra (ML Kit, sur l'appareil).
class QrCameraScreen extends StatefulWidget {
  const QrCameraScreen({super.key, required this.t});
  final Strings t;
  @override
  State<QrCameraScreen> createState() => _QrCameraScreenState();
}

class _QrCameraScreenState extends State<QrCameraScreen> {
  final _c = MobileScannerController(formats: const [BarcodeFormat.qrCode]);
  bool _done = false;

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: Text(widget.t('qr.scan.camera'))),
        body: Stack(children: [
          MobileScanner(
            controller: _c,
            onDetect: (cap) {
              final v = cap.barcodes.firstOrNull?.rawValue;
              if (v == null || _done) return;
              _done = true;
              HapticFeedback.mediumImpact();
              Navigator.pop(context, v);
            },
          ),
          Center(
            child: Container(
              width: 240, height: 240,
              decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 3), borderRadius: BorderRadius.circular(24)),
            ),
          ),
        ]),
      );
}

/// Contenu lu : copier, ouvrir le lien.
class QrResultCard extends StatelessWidget {
  const QrResultCard({super.key, required this.t, required this.value});
  final Strings t;
  final String value;
  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final uri = Uri.tryParse(value);
    final isLink = uri != null && (uri.scheme == 'http' || uri.scheme == 'https');
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: p.localBg, borderRadius: BorderRadius.circular(18)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(t('qr.scan.result'), style: Theme.of(context).textTheme.labelLarge?.copyWith(color: p.localInk)),
        const SizedBox(height: 8),
        SelectableText(value, style: Theme.of(context).textTheme.bodyLarge),
        const SizedBox(height: 12),
        Wrap(spacing: 8, children: [
          OutlinedButton.icon(
            onPressed: () {
              Clipboard.setData(ClipboardData(text: value));
              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t('common.copied'))));
            },
            icon: const Icon(Icons.content_copy_rounded),
            label: Text(t('common.copy')),
          ),
          if (isLink)
            FilledButton.icon(
              onPressed: () => launchUrl(uri, mode: LaunchMode.externalApplication),
              icon: const Icon(Icons.open_in_new_rounded),
              label: Text(t('qr.scan.openLink')),
            ),
        ]),
      ]),
    );
  }
}
