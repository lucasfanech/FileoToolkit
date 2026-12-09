// ignore_for_file: deprecated_member_use
import 'dart:convert';
import 'dart:typed_data';

import 'package:exif/exif.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:share_plus/share_plus.dart';

import '../core/catalog.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/sniff.dart';
import '../core/state.dart';
import '../engines/ai.dart' as ai;
import '../engines/info.dart';
import '../engines/qr.dart' as qr;
import '../engines/types.dart';
import '../ui/options.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'job_screen.dart';
import 'panels/pdf_pages.dart';
import 'panels/qr_panel.dart';
import 'panels/signature.dart';

const _reorderable = {'pdf.merge', 'pdf.from-images', 'archive.zip'};
const infoTools = {'file.info', 'image.metadata', 'qr.scan'};

class ToolScreen extends ConsumerStatefulWidget {
  const ToolScreen({super.key, required this.toolId, this.initial = const []});
  final String toolId;
  final List<InFile> initial;
  @override
  ConsumerState<ToolScreen> createState() => _ToolScreenState();
}

class _ToolScreenState extends ConsumerState<ToolScreen> {
  late final Tool? tool = ref.read(catalogProvider).byId(widget.toolId);
  final _files = <InFile>[];
  late final Map<String, Object?> _values = tool?.defaults() ?? {};
  bool _useServer = false;
  bool _target2mb = false;
  String _password = '';
  bool _passwordOk = false;
  Set<int> _pages = {};
  List<({int index, int rotate})>? _order;
  Uint8List? _sigPng;
  Placement? _sigPlace;
  String? _sigDate;
  final _qr = QrState();
  // Outils d'information
  bool _busy = false;
  FileInfo? _info;
  Map<String, String>? _meta;
  String? _qrText;
  bool _qrNone = false;

  Strings get t => ref.read(tProvider);

  @override
  void initState() {
    super.initState();
    if (tool != null) {
      if (tool!.isServerOnly) _useServer = true;
      // Outils IA : langue du résumé et langue cible = langue de l'interface par défaut.
      final lang = ref.read(settingsProvider).lang;
      for (final key in const ['target', 'lang']) {
        if (tool!.options.any((o) => o.key == key)) _values[key] = lang;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        ref.read(settingsProvider.notifier).used(tool!.id);
        _add(widget.initial);
      });
    }
  }

  Future<void> _add(List<InFile> files) async {
    if (files.isEmpty) return;
    final ok = files.where((f) => tool!.accepts(f.mime)).toList();
    if (ok.length < files.length) toast(context, t('errors.unsupported'));
    final room = tool!.maxFiles - _files.length;
    if (ok.length > room) toast(context, t('errors.tooManyFiles', {'n': tool!.maxFiles}));
    setState(() {
      if (tool!.maxFiles == 1) _files.clear();
      _files.addAll(ok.take(tool!.maxFiles == 1 ? 1 : room));
      _pages = {};
      _order = null;
    });
    if (infoTools.contains(tool!.id) && _files.isNotEmpty) _runInfo();
  }

  Future<void> _pick() async => _add(await pickFiles(multiple: tool!.maxFiles > 1));

  Future<void> _runInfo() async {
    final f = _files.first;
    setState(() {
      _busy = true;
      _info = null;
      _meta = null;
      _qrText = null;
      _qrNone = false;
    });
    try {
      switch (tool!.id) {
        case 'file.info':
          _info = await fileInfo(f);
        case 'image.metadata':
          final tags = await readExifFromBytes(await f.file.readAsBytes());
          _meta = {for (final e in tags.entries) if (!e.key.startsWith('JPEGThumbnail') && !e.key.contains('MakerNote')) e.key: e.value.printable};
        case 'qr.scan':
          _qrText = await qr.scanImage(f.file.path);
          _qrNone = _qrText == null;
      }
    } on Object catch (e) {
      if (mounted) toast(context, errorText(t, e));
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _scanCamera() async {
    final v = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => QrCameraScreen(t: t)));
    if (v != null) setState(() => _qrText = v);
  }

  String? _validate() {
    final id = tool!.id;
    if (id != 'qr.generate' && _files.isEmpty) return t('errors.noFiles');
    if (id == 'pdf.protect' && (_password.isEmpty || !_passwordOk)) return t(_password.isEmpty ? 'errors.noPassword' : 'opt.password.mismatch');
    if (id == 'pdf.unlock' && _password.isEmpty) return t('errors.noPassword');
    if (id == 'pdf.pages' && _pages.isEmpty) return t('tool.selectPages');
    if (id == 'pdf.sign' && _sigPng == null) return t('errors.noSignature');
    if (!_useServer) {
      final me = ref.read(sessionProvider).me;
      final max = (me?.isPremium ?? false) ? Config.localMaxMbPremium : Config.localMaxMbFree;
      for (final f in _files) {
        final size = fileSize(f.file);
        if (size < 0) return t('errors.unprocessable_file');
        if (size > max * 1024 * 1024) return t('errors.tooLargeLocal', {'max': max});
      }
    }
    return null;
  }

  void _start() {
    final err = _validate();
    if (err != null) {
      toast(context, err);
      return;
    }
    final o = {..._values};
    if (const {'pdf.protect', 'pdf.unlock', 'archive.extract'}.contains(tool!.id)) o['password'] = _password;
    final extra = <String, Object?>{
      if (tool!.id == 'pdf.pages') 'pages': (_pages.toList()..sort()),
      if (tool!.id == 'pdf.organize' && _order != null) 'order': _order,
      if (tool!.id == 'pdf.sign') ...{'signature': _sigPng, 'place': _sigPlace, 'date': _sigDate},
      if (tool!.id == 'pdf.compress') 'target2mb': _target2mb,
      if (tool!.id == 'qr.generate') ...{'qrData': _qr.data, 'qrStyle': _qr.style, 'qrFormat': _qr.format},
    };
    context.push('/job', extra: JobRequest(tool: tool!, files: [..._files], options: o, extra: extra, server: _useServer));
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final s = ref.watch(settingsProvider);
    if (tool == null) return Scaffold(appBar: AppBar(), body: Center(child: Text(t('errors.unsupported'))));
    final tool_ = tool!;
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final fav = s.favorites.contains(tool_.id);
    final isInfo = infoTools.contains(tool_.id);
    final privacy = _useServer ? t('tool.server') : tool_.canUseServer ? t('tool.localOrServer') : t('tool.local');

    return Scaffold(
      appBar: AppBar(
        title: Text(t('tools.${tool_.id}.name')),
        actions: [
          IconButton(
            tooltip: t(fav ? 'tool.unfavorite' : 'tool.favorite'),
            icon: Icon(fav ? Icons.star_rounded : Icons.star_outline_rounded, color: fav ? p.accent : null),
            onPressed: () => ref.read(settingsProvider.notifier).toggleFavorite(tool_.id),
          ),
        ],
      ),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
        PrivacyBanner(
          server: _useServer,
          text: tool_.engine == 'workers-ai'
              ? t(tool_.id == 'ai.transcribe' ? 'tool.aiAudio' : 'tool.ai')
              : _useServer ? t('tool.server') : (tool_.canUseServer && !_useServer ? t('tool.local') : privacy),
        ),
        const SizedBox(height: 14),
        Text(t('tools.${tool_.id}.desc'), style: tt.bodyMedium?.copyWith(color: p.muted)),
        const SizedBox(height: 14),
        if (tool_.id == 'qr.generate')
          QrPanel(t: t, state: _qr, onChanged: () => setState(() {}))
        else
          _filesSection(context, tool_),
        if (tool_.id == 'qr.scan') ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: _scanCamera, icon: const Icon(Icons.qr_code_scanner_rounded), label: Text(t('qr.scan.camera'))),
        ],
        if (isInfo) ..._infoResults(context),
        if (!isInfo && tool_.id != 'qr.generate' && _files.isNotEmpty) ..._optionsSection(context, tool_),
      ]),
      bottomNavigationBar: isInfo
          ? null
          : SafeArea(
              minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              child: FilledButton.icon(
                onPressed: _start,
                icon: Icon(toolIcon(tool_.icon)),
                label: Text(tool_.id == 'qr.generate' ? t('qr.export') : t('tools.${tool_.id}.name')),
              ),
            ),
    );
  }

  Widget _filesSection(BuildContext context, Tool tool) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final lang = ref.watch(settingsProvider).lang;
    if (_files.isEmpty) {
      return Tile(
        onTap: _pick,
        color: p.primaryContainer,
        border: false,
        padding: const EdgeInsets.symmetric(vertical: 32, horizontal: 16),
        child: Column(children: [
          Icon(Icons.upload_file_rounded, size: 40, color: p.onPrimaryContainer),
          const SizedBox(height: 10),
          Text(t(tool.maxFiles > 1 ? 'tool.choose' : 'tool.chooseOne'), style: tt.titleMedium?.copyWith(color: p.onPrimaryContainer)),
          if (tool.maxFiles > 1) Text(t('tool.maxFiles', {'n': tool.maxFiles}), style: tt.bodySmall?.copyWith(color: p.onPrimaryContainer)),
        ]),
      );
    }
    Widget row(int i) {
      final f = _files[i];
      return Padding(
        key: ValueKey(f.file.path),
        padding: const EdgeInsets.only(bottom: 8),
        child: Tile(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(children: [
            if (_reorderable.contains(tool.id) && _files.length > 1)
              ReorderableDragStartListener(index: i, child: Padding(padding: const EdgeInsets.only(right: 8), child: Icon(Icons.drag_indicator_rounded, color: p.muted))),
            Icon(mimeIcon(f.mime), color: p.accent),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(f.name, style: tt.titleSmall, maxLines: 1, overflow: TextOverflow.ellipsis),
                Text('${f.ext.toUpperCase()} · ${formatBytes(fileSize(f.file), lang)}', style: tt.bodySmall),
              ]),
            ),
            IconButton(tooltip: t('common.remove'), icon: const Icon(Icons.close_rounded), onPressed: () => setState(() => _files.removeAt(i))),
          ]),
        ),
      );
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (_reorderable.contains(tool.id) && _files.length > 1)
        ReorderableListView(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          buildDefaultDragHandles: false,
          onReorder: (a, b) => setState(() {
            final x = _files.removeAt(a);
            _files.insert(b > a ? b - 1 : b, x);
          }),
          children: [for (var i = 0; i < _files.length; i++) row(i)],
        )
      else
        for (var i = 0; i < _files.length; i++) row(i),
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: TextButton.icon(
          onPressed: _pick,
          icon: Icon(tool.maxFiles > 1 ? Icons.add_rounded : Icons.swap_horiz_rounded),
          label: Text(tool.maxFiles > 1 ? t('tool.addMore') : t('common.change')),
        ),
      ),
    ]);
  }

  List<Widget> _optionsSection(BuildContext context, Tool tool) {
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final hasOptions = tool.options.any((o) => !hiddenOptions(tool.id, _values).contains(o.key));
    return [
      if (tool.id == 'pdf.pages') ...[
        const SizedBox(height: 8),
        OptionsForm(tool: tool, t: t, values: _values, onChanged: (k, v) => setState(() => _values[k] = v)),
        PagePicker(file: _files.first, t: t, selected: _pages, onChanged: (s) => setState(() => _pages = s)),
      ] else if (tool.id == 'pdf.organize')
        PageOrganizer(file: _files.first, t: t, order: _order, onChanged: (o) => setState(() => _order = o))
      else if (tool.id == 'pdf.sign')
        SignaturePanel(
          key: ValueKey(_files.first.file.path),
          file: _files.first,
          t: t,
          onChanged: (png, place, date) => setState(() {
            _sigPng = png;
            _sigPlace = place;
            _sigDate = date;
          }),
        )
      else ...[
        if (tool.id == 'pdf.compress') ...[
          Text(t('opt.level'), style: tt.titleMedium),
          const SizedBox(height: 10),
          for (final lv in const ['low', 'recommended', 'extreme'])
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Tile(
                color: _values['level'] == lv ? p.primaryContainer : null,
                onTap: () => setState(() => _values['level'] = lv),
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Flexible(child: Text(t('optv.level.$lv'), style: tt.titleMedium)),
                        if (lv == 'recommended') ...[
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                            decoration: BoxDecoration(color: p.primary, borderRadius: BorderRadius.circular(8)),
                            child: Text(t('opt.balanced'), style: TextStyle(color: p.onPrimary, fontSize: 11, fontWeight: FontWeight.w700)),
                          ),
                        ],
                      ]),
                      Text(t('optv.level.$lv.d'), style: tt.bodySmall),
                    ]),
                  ),
                  Radio<String>(value: lv, groupValue: '${_values['level']}', onChanged: (v) => setState(() => _values['level'] = v)),
                ]),
              ),
            ),
          Tile(
            child: CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _target2mb,
              onChanged: (v) => setState(() => _target2mb = v ?? false),
              title: Text(t('opt.target2mb'), style: tt.titleSmall),
              subtitle: Text(t('opt.target2mb.d')),
            ),
          ),
          const SizedBox(height: 12),
        ],
        if (const {'pdf.protect', 'pdf.unlock', 'archive.extract'}.contains(tool.id)) ...[
          const SizedBox(height: 6),
          PasswordFields(
            t: t,
            confirm: tool.id == 'pdf.protect',
            hint: t(tool.id == 'pdf.protect' ? 'opt.password.protectHint' : tool.id == 'pdf.unlock' ? 'opt.password.unlockHint' : 'opt.password.archiveHint'),
            onChanged: (pw, ok) => setState(() {
              _password = pw;
              _passwordOk = ok;
            }),
          ),
          const SizedBox(height: 16),
        ],
        if (hasOptions) ...[
          Text(t('tool.options'), style: tt.titleMedium),
          const SizedBox(height: 12),
          OptionsForm(tool: tool, t: t, values: _values, server: _useServer, onChanged: (k, v) => setState(() => _values[k] = v)),
        ],
      ],
      if (tool.canUseServer && !tool.isServerOnly)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Tile(
            child: SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: _useServer,
              onChanged: (v) => setState(() {
                _useServer = v;
                final hidden = androidHiddenValues[tool.id] ?? const {};
                if (!v) {
                  for (final e in hidden.entries) {
                    if (e.value.contains(_values[e.key])) _values[e.key] = tool.defaults()[e.key];
                  }
                }
              }),
              title: Text(t('tool.useServer'), style: tt.titleSmall),
              subtitle: Text(t('tool.useServerHint')),
            ),
          ),
        ),
      if (_aiHint(tool) case final hint?)
        Padding(padding: const EdgeInsets.only(top: 8), child: Text(hint, style: tt.bodySmall?.copyWith(color: p.muted))),
    ];
  }

  /// Précision sous les options des outils IA (plafonds, conseils).
  String? _aiHint(Tool tool) => switch (tool.id) {
        'ai.ocr' => t('ai.ocrNote'),
        'ai.summarize' => t('ai.textLimit', {'n': ai.summaryMaxChars}),
        'ai.translate' => t('ai.textLimit', {'n': ai.translateMaxChars}),
        'ai.transcribe' => t('ai.audioLimit'),
        _ => null,
      };

  List<Widget> _infoResults(BuildContext context) {
    final tt = Theme.of(context).textTheme;
    final p = context.pal;
    final lang = ref.watch(settingsProvider).lang;
    if (_busy) return [const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))];
    Widget kv(String k, String v) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(width: 130, child: Text(k, style: tt.bodySmall)),
            Expanded(child: SelectableText(v, style: tt.bodyMedium?.copyWith(fontWeight: FontWeight.w600))),
          ]),
        );
    final out = <Widget>[];
    if (_qrText != null) out.addAll([const SizedBox(height: 12), QrResultCard(t: t, value: _qrText!)]);
    if (_qrNone) out.addAll([const SizedBox(height: 12), Text(t('qr.scan.none'), style: tt.bodyLarge)]);
    final info = _info;
    if (info != null) {
      String dur(double s) => '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).round().toString().padLeft(2, '0')}';
      out.addAll([
        const SizedBox(height: 12),
        Tile(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            kv(t('info.type'), info.kind == null ? t('file.unknown') : '${info.kind!.ext.toUpperCase()} · ${info.kind!.mime}'),
            kv(t('info.extension'), info.extension.isEmpty ? '—' : '.${info.extension}'),
            kv(t('info.size'), formatBytes(info.size, lang)),
            if (info.width != null) kv(t('info.dimensions'), '${info.width} × ${info.height} px'),
            if (info.duration != null && info.duration! > 0) kv(t('info.duration'), dur(info.duration!)),
            if (info.pages != null) kv(t('info.pages'), '${info.pages}'),
            kv(t('info.modified'), MaterialLocalizations.of(context).formatFullDate(info.modified)),
            if (info.mismatch)
              Container(
                margin: const EdgeInsets.only(top: 8),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: p.dangerBg, borderRadius: BorderRadius.circular(12)),
                child: Text(t('info.mismatch'), style: TextStyle(color: p.dangerInk, fontWeight: FontWeight.w600)),
              ),
          ]),
        ),
      ]);
    }
    final meta = _meta;
    if (meta != null) {
      out.addAll([
        const SizedBox(height: 12),
        Tile(
          child: meta.isEmpty
              ? Text(t('info.noMetadata'))
              : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final e in meta.entries) kv(e.key, e.value)]),
        ),
        if (meta.isNotEmpty) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: () => SharePlus.instance.share(ShareParams(text: const JsonEncoder.withIndent('  ').convert(meta))),
            icon: const Icon(Icons.share_rounded),
            label: Text(t('common.share')),
          ),
          const SizedBox(height: 6),
          FilledButton.tonalIcon(
            onPressed: () => context.push('/tool/image.strip-exif', extra: [..._files]),
            icon: const Icon(Icons.location_off_rounded),
            label: Text(t('tools.image.strip-exif.name')),
          ),
        ],
      ]);
    }
    return out;
  }
}
