// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/catalog.dart';
import '../core/i18n.dart';
import 'theme.dart';

/// Options cachées selon les autres valeurs (mêmes règles que le site).
Set<String> hiddenOptions(String toolId, Map<String, Object?> o) => switch (toolId) {
      'pdf.split' => o['mode'] == 'ranges' ? {'every', 'sizeMb'} : o['mode'] == 'every' ? {'ranges', 'sizeMb'} : {'ranges', 'every'},
      'image.compress' => o['mode'] == 'quality' ? {'targetKb'} : {'quality'},
      'image.resize' => o['mode'] == 'pixels' ? {'percent', 'preset'} : o['mode'] == 'percent' ? {'width', 'height', 'preset'} : {'width', 'height', 'percent'},
      'image.form-photo' => o['preset'] == 'custom' ? {} : {'width', 'height'},
      'image.convert' => const ['jpg', 'webp'].contains(o['to']) ? (o['to'] == 'jpg' ? {} : {'stripExif'}) : {'quality', 'stripExif'},
      'pdf.pages' => {'pages'},
      'pdf.compress' => {'level'},
      'pdf.protect' || 'pdf.unlock' || 'archive.extract' || 'archive.zip' => {'password'},
      'qr.generate' => {'type', 'format'},
      // Langue de la réponse : celle de l'interface.
      'ai.summarize' || 'ai.summarize-audio' || 'ai.ask' => {'lang'},
      'pdf.metadata' => o['action'] == 'erase' ? {'title', 'author', 'subject', 'keywords'} : {},
      'pdf.watermark' => o['kind'] == 'image' ? {'text', 'size'} : {'scale'},
      'image.redact' => o['effect'] == 'black' ? {'strength'} : {},
      'image.combine' => o['layout'] == 'grid' ? {} : {'columns'},
      _ => {},
    };

/// Valeurs que l'app Android ne sait pas produire sur l'appareil (proposées en mode serveur).
const androidHiddenValues = {
  'image.convert': {'to': {'avif'}},
  'video.convert': {'to': {'webm'}},
};

const _sliders = {'quality', 'opacity', 'scale', 'strength', 'focus'};

class OptionsForm extends StatelessWidget {
  const OptionsForm({super.key, required this.tool, required this.t, required this.values, required this.onChanged, this.server = false, this.only = const {}, this.revision = 0});
  final bool server;
  /// Valeurs utiles d'une option selon le fichier (formats de sortie d'un document).
  final Map<String, List<String>> only;
  /// Change quand les valeurs ont été remplacées de l'extérieur : les champs de texte sont alors recréés.
  final int revision;
  final Tool tool;
  final Strings t;
  final Map<String, Object?> values;
  final void Function(String key, Object? value) onChanged;

  @override
  Widget build(BuildContext context) {
    final hide = hiddenOptions(tool.id, values);
    final fields = [for (final o in tool.options) if (!hide.contains(o.key)) o];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final o in fields) Padding(padding: const EdgeInsets.only(bottom: 18), child: _field(context, o)),
    ]);
  }

  String _label(String key) {
    if (tool.id == 'pdf.page-numbers' && key == 'start') return t('opt.startPage');
    if (tool.id == 'archive.zip' && key == 'level') return t('opt.compressionLevel');
    return t('opt.$key');
  }

  String? _hint(String key) {
    final k = key == 'height' && tool.id == 'image.resize'
        ? 'opt.height.auto'
        : (key == 'start' || key == 'end') && tool.id != 'pdf.page-numbers'
            ? (key == 'end' ? 'opt.end.hint' : 'opt.time.hint')
            : 'opt.$key.hint';
    return t.has(k) ? t(k) : null;
  }

  String _valueLabel(String key, String v) {
    // Langues : leur nom dans la langue elle-même.
    final k = 'optv.$key.$v';
    if (t.has(k)) return t(k);
    if (key == 'target' || key == 'lang') return langOf(v).native;
    if (key == 'rotate') return '$v°';
    if (key == 'speed') return '$v×';
    if (key == 'bitrate') return '$v kbps';
    return v.toUpperCase();
  }

  Widget _field(BuildContext context, ToolOption o) {
    final tt = Theme.of(context).textTheme;
    final p = context.pal;
    final label = _label(o.key);
    final v = values[o.key];
    switch (o.type) {
      case 'enum':
        final hidden = server ? const <String>{} : androidHiddenValues[tool.id]?[o.key] ?? const <String>{};
        final vals = (only[o.key] ?? o.values).where((x) => !hidden.contains(x)).toList();
        final labels = [for (final x in vals) _valueLabel(o.key, x)];
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: tt.labelLarge),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (var i = 0; i < vals.length; i++)
              ChoiceChip(
                label: Text(labels[i]),
                selected: '$v' == vals[i],
                showCheckmark: false,
                onSelected: (_) => onChanged(o.key, vals[i]),
              ),
          ]),
        ]);
      case 'bool':
        return SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(label, style: tt.bodyLarge),
          value: v == true,
          onChanged: (x) => onChanged(o.key, x),
        );
      case 'int':
        final n = (v as num?)?.toInt() ?? o.min ?? 0;
        if (_sliders.contains(o.key)) {
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(label, style: tt.labelLarge)),
              Text('$n %', style: tt.labelLarge?.copyWith(color: p.primary)),
            ]),
            Slider(
              value: n.toDouble().clamp((o.min ?? 0).toDouble(), (o.max ?? 100).toDouble()),
              min: (o.min ?? 0).toDouble(),
              max: (o.max ?? 100).toDouble(),
              divisions: (o.max ?? 100) - (o.min ?? 0),
              label: '$n',
              onChanged: (x) => onChanged(o.key, x.round()),
            ),
          ]);
        }
        return _NumberField(key: ValueKey('${tool.id}.${o.key}'), label: label, hint: _hint(o.key), value: n, min: o.min ?? 0, max: o.max ?? 1 << 30, onChanged: (x) => onChanged(o.key, x));
      default:
        return _TextOption(
          key: ValueKey('${tool.id}.${o.key}.$revision'),
          multiline: o.key == 'question',
          label: label,
          hint: _hint(o.key),
          value: '${v ?? ''}',
          maxLength: o.maxLength,
          onChanged: (x) => onChanged(o.key, x),
        );
    }
  }
}

class _NumberField extends StatefulWidget {
  const _NumberField({super.key, required this.label, required this.value, required this.min, required this.max, required this.onChanged, this.hint});
  final String label;
  final String? hint;
  final int value, min, max;
  final ValueChanged<int> onChanged;
  @override
  State<_NumberField> createState() => _NumberFieldState();
}

class _NumberFieldState extends State<_NumberField> {
  late final _c = TextEditingController(text: '${widget.value}');
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
        controller: _c,
        keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
        decoration: InputDecoration(labelText: widget.label, helperText: widget.hint),
        onChanged: (s) {
          final n = int.tryParse(s);
          if (n != null) widget.onChanged(n.clamp(widget.min, widget.max));
        },
      );
}

class _TextOption extends StatefulWidget {
  const _TextOption({super.key, required this.label, required this.value, required this.onChanged, this.hint, this.maxLength, this.multiline = false});
  final bool multiline;
  final String label;
  final String? hint;
  final String value;
  final int? maxLength;
  final ValueChanged<String> onChanged;
  @override
  State<_TextOption> createState() => _TextOptionState();
}

class _TextOptionState extends State<_TextOption> {
  late final _c = TextEditingController(text: widget.value);
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
        controller: _c,
        maxLength: widget.maxLength,
        minLines: 1,
        maxLines: widget.multiline ? 5 : 1,
        decoration: InputDecoration(labelText: widget.label, helperText: widget.hint, counterText: ''),
        onChanged: widget.onChanged,
      );
}

/// Mot de passe (avec confirmation pour la protection).
class PasswordFields extends StatefulWidget {
  const PasswordFields({super.key, required this.t, required this.confirm, required this.hint, required this.onChanged});
  final Strings t;
  final bool confirm;
  final String hint;
  /// (mot de passe, valide)
  final void Function(String, bool) onChanged;
  @override
  State<PasswordFields> createState() => _PasswordFieldsState();
}

class _PasswordFieldsState extends State<PasswordFields> {
  final _a = TextEditingController();
  final _b = TextEditingController();
  bool _show = false;

  void _emit() => widget.onChanged(_a.text, !widget.confirm || _a.text == _b.text);

  @override
  void dispose() {
    _a.dispose();
    _b.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final mismatch = widget.confirm && _b.text.isNotEmpty && _a.text != _b.text;
    final eye = IconButton(
      icon: Icon(_show ? Icons.visibility_off_rounded : Icons.visibility_rounded),
      onPressed: () => setState(() => _show = !_show),
    );
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(
        controller: _a,
        obscureText: !_show,
        autofillHints: const [AutofillHints.password],
        decoration: InputDecoration(labelText: widget.t('opt.password'), suffixIcon: eye, helperText: widget.hint, helperMaxLines: 3),
        onChanged: (_) => setState(_emit),
      ),
      if (widget.confirm) ...[
        const SizedBox(height: 14),
        TextField(
          controller: _b,
          obscureText: !_show,
          decoration: InputDecoration(labelText: widget.t('opt.passwordConfirm'), errorText: mismatch ? widget.t('opt.password.mismatch') : null),
          onChanged: (_) => setState(_emit),
        ),
      ],
    ]);
  }
}
