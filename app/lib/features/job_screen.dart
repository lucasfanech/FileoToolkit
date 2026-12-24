// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_file_dialog/flutter_file_dialog.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_mobile_ads/google_mobile_ads.dart';
import 'package:open_filex/open_filex.dart';
import 'package:share_plus/share_plus.dart';

import '../core/api.dart';
import '../core/catalog.dart';
import '../core/history.dart';
import '../core/services.dart';
import '../core/sniff.dart';
import '../core/state.dart';
import '../engines/ai.dart' as ai;
import '../engines/archive.dart' as archive;
import '../engines/media.dart' as media;
import '../engines/qr.dart' as qr;
import '../engines/run.dart';
import '../engines/types.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'sheets.dart';

/// Outils IA qui écoutent un son ou une vidéo.
const speechTools = {'ai.transcribe', 'ai.subtitles', 'ai.summarize-audio'};
const _srt = 'application/x-subrip';
/// L'API ne connaît pas (encore) l'outil : réessayer tout de suite ne servirait à rien.
const _unknownTool = {'not_found', 'local_only', 'not_ai_tool', 'use_ai_endpoint'};

class JobRequest {
  JobRequest({required this.tool, required this.files, required this.options, required this.extra, required this.server});
  final Tool tool;
  final List<InFile> files;
  final Map<String, Object?> options;
  final Extra extra;
  final bool server;
}

/// Traitement en cours puis résultat (maquettes 05 et 06).
class JobScreen extends ConsumerStatefulWidget {
  const JobScreen({super.key, required this.request}) : entry = null;
  const JobScreen.fromHistory({super.key, required this.entry}) : request = null;
  final JobRequest? request;
  final HistoryEntry? entry;
  @override
  ConsumerState<JobScreen> createState() => _JobScreenState();
}

class _JobScreenState extends ConsumerState<JobScreen> {
  double _progress = 0;
  String _phase = 'running';
  int? _queue;
  String? _label;
  Object? _error;
  bool _cancel = false;
  HistoryEntry? _entry;
  String? _jobId;
  bool _deleted = false;
  int? _expiresAt;
  BannerAd? _banner;
  bool _bannerReady = false;
  /// Texte du résultat des outils IA (affiché avec un bouton Copier).
  String? _text;
  bool _truncated = false;

  JobRequest? get req => widget.request;

  @override
  void initState() {
    super.initState();
    _entry = widget.entry;
    if (_entry == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _run());
    } else {
      unawaited(_loadText(_entry!));
    }
  }

  @override
  void dispose() {
    _cancel = true;
    _banner?.dispose();
    super.dispose();
  }

  void _onProgress(double r, [String? label]) {
    if (!mounted) return;
    setState(() {
      _progress = r.clamp(0, 1);
      _label = label;
    });
  }

  Future<void> _run() async {
    final r = req!;
    final t = ref.read(tProvider);
    final aiServer = r.tool.engine == 'workers-ai';
    setState(() {
      _error = null;
      _progress = 0;
      _phase = aiServer ? (speechTools.contains(r.tool.id) ? 'audio' : 'extract') : r.server ? 'upload' : 'running';
    });
    final id = DateTime.now().millisecondsSinceEpoch.toString();
    if (_showsAds) unawaited(Ads.instance.preloadInterstitial());
    final dir = await newJobDir(id);
    try {
      List<OutFile> outs;
      if (r.server && aiServer) {
        outs = await _runAi(r, dir);
      } else if (r.server) {
        outs = await _runServer(r, dir);
      } else if (r.tool.id == 'qr.generate') {
        outs = [await qr.exportQr(r.extra['qrData'] as String, r.extra['qrStyle'] as qr.QrStyle, r.extra['qrFormat'] as String, dir)];
      } else {
        outs = await runLocal(
          LocalRun(
            toolId: r.tool.id,
            files: r.files,
            options: r.options,
            dir: dir,
            extra: r.extra,
            labels: {'page': t('common.page', {'n': '{n}'}), 'before': t('combine.before'), 'after': t('combine.after'), 'lang': ref.read(settingsProvider).lang},
          ),
          _onProgress,
          () => _cancel,
        );
      }
      if (_cancel) return;
      var before = 0;
      for (final f in r.files) {
        before += await f.file.length();
      }
      var after = 0;
      for (final o in outs) {
        after += await o.file.length();
      }
      final entry = HistoryEntry(
        id: id, toolId: r.tool.id,
        inputName: r.files.isEmpty ? '' : (r.files.length == 1 ? r.files.first.name : t('common.files', {'n': r.files.length})),
        outputs: [for (final o in outs) (path: o.file.path, name: o.name, mime: o.mime)],
        at: DateTime.now(), local: !r.server, sizeBefore: r.files.isEmpty ? null : before, sizeAfter: after,
      );
      ref.read(historyProvider.notifier).add(entry);
      // Comptes gratuits : une vidéo après chaque traitement, sauf si l'utilisateur vient d'en regarder une
      // pour débloquer ce traitement. Le résultat est déjà enregistré dans l'historique.
      if (_showsAds && !_rewardWatched && mounted) await Ads.instance.showInterstitial();
      if (mounted) setState(() => _entry = entry);
      await _loadText(entry);
      _loadBanner();
    } on Object catch (e) {
      if (_cancel) return;
      try {
        dir.deleteSync(recursive: true);
      } on Object {
        // Rien.
      }
      if (!mounted) return;
      // Connexion ou vidéo refusée : rien n'est parti, on revient aux réglages de l'outil.
      if (e is ToolError && e.code == 'cancelled') return context.pop();
      setState(() => _error = e is ApiError && _unknownTool.contains(e.code) ? ToolError('tool_unavailable') : e);
    }
  }

  /// Connexion (invité ou Google) avant un traitement serveur.
  Future<void> _ensureSession() async {
    final api = ref.read(apiProvider);
    if (ref.read(sessionProvider).me == null && api.token == null) {
      if (!mounted || !await showLoginSheet(context, ref)) throw ToolError('cancelled');
    }
    await ref.read(sessionProvider.notifier).ensure();
  }

  /// Lance [attempt] ; si le quota gratuit ou un crédit IA manque, propose une vidéo récompensée
  /// (ou le Premium) puis relance une fois.
  Future<T> _withReward<T>(Future<T> Function() attempt) async {
    for (var i = 0; i < 2; i++) {
      try {
        return await attempt();
      } on ApiError catch (e) {
        if (i == 0 && (e.code == 'server_daily_limit' || e.code == 'reward_required') && mounted) {
          final choice = await showRewardSheet(context, ref, ai: e.code == 'reward_required');
          if (choice == RewardChoice.watched) {
            _rewardWatched = true;
            continue;
          }
          if (choice == RewardChoice.premium && mounted) {
            await context.push('/premium');
            if (mounted && (ref.read(sessionProvider).me?.isPremium ?? false)) continue;
          }
          throw ToolError('cancelled');
        }
        if (e.code == 'premium_required' && mounted) context.push('/premium');
        rethrow;
      }
    }
    throw ToolError('generic');
  }

  void _setPhase(String phase, [double progress = 0]) {
    if (!mounted) return;
    setState(() {
      _phase = phase;
      _progress = progress;
      _label = null;
    });
  }

  /// Outils IA (POST /v1/ai/run) : texte extrait ou son réencodé ici, rien n'est stocké sur le serveur.
  Future<List<OutFile>> _runAi(JobRequest r, Directory dir) async {
    await _ensureSession();
    final api = ref.read(apiProvider);
    final f = r.files.first;
    final base = baseName(f.name);
    final id = r.tool.id;
    final target = '${r.options['target'] ?? ''}';
    final payload = <String, Object?>{if (id != 'ai.transcribe') 'options': r.options};
    if (speechTools.contains(id)) {
      _setPhase('audio');
      payload['audio'] = await ai.speechBase64(f, dir, (x, [l]) => _onProgress(x * 0.4, l), () => _cancel);
    } else {
      _setPhase('extract');
      final max = ai.textLimitOf(id);
      void step(double x, [String? l]) => _onProgress(x * 0.3, l);
      // Une facture est souvent une photo ou un scan : lecture du texte ici même, avant l'envoi.
      final src = id == 'ai.extract-data'
          ? await ai.extractOrRead(f, max, ref.read(settingsProvider).lang, dir, step, () => _cancel)
          : await ai.extractText(f, max, onProgress: step);
      _truncated = src.truncated;
      payload['text'] = src.text;
    }
    if (_cancel) throw ToolError('cancelled');
    _setPhase('ai');
    final res = await _withReward(() => api.runAi(id, payload));
    unawaited(ref.read(sessionProvider.notifier).refresh());
    String field(String k) => res[k] as String? ?? '';
    final text = field('text');
    switch (id) {
      case 'ai.transcribe':
        return [await ai.writeText(dir, '$base.txt', text), await ai.writeText(dir, '$base.srt', field('srt'), mime: _srt)];
      case 'ai.summarize-audio':
        return [await ai.writeText(dir, '${base}_summary.txt', text), await ai.writeText(dir, '$base.txt', field('transcript'))];
      case 'ai.subtitles':
        final srt = await ai.writeText(dir, '$base${target == 'none' ? '' : '_$target'}.srt', field('srt'), mime: _srt);
        if (r.options['output'] != 'track' || !(f.mime?.startsWith('video/') ?? false)) return [srt];
        _setPhase('running');
        return [await media.addSubtitleTrack(f, srt.file, dir, '${base}_subtitles', _onProgress, () => _cancel), srt];
      case 'ai.extract-data':
        // BOM : Excel lit alors le CSV en UTF-8.
        return [await ai.writeText(dir, '$base.csv', '\ufeff${field('csv')}', mime: 'text/csv'), await ai.writeText(dir, '$base.json', text, mime: 'application/json')];
      case 'ai.translate' when f.mime == _srt:
        return [await ai.writeText(dir, '${base}_$target.srt', text, mime: _srt)];
    }
    final suffix = switch (id) { 'ai.translate' => target, 'ai.ask' => 'answer', 'ai.rewrite' => 'edited', _ => 'summary' };
    return [await ai.writeText(dir, '${base}_$suffix.txt', text)];
  }

  /// Résultat texte des outils IA : lu depuis le texte produit (aussi depuis l'historique).
  Future<void> _loadText(HistoryEntry e) async {
    if (!e.toolId.startsWith('ai.')) return;
    final o = ['.txt', '.srt', '.json'].map((s) => e.outputs.where((x) => x.name.endsWith(s)).firstOrNull).nonNulls.firstOrNull;
    if (o == null) return;
    try {
      final s = await File(o.path).readAsString();
      if (mounted) setState(() => _text = s.length > 100000 ? '${s.substring(0, 100000)}…' : s.trimRight());
    } on Object {
      // Fichier supprimé de l'historique : rien à afficher.
    }
  }

  Future<List<OutFile>> _runServer(JobRequest r, Directory dir) async {
    await _ensureSession();
    var f = r.files.where((x) => x.mime?.startsWith('video/') ?? false).firstOrNull ?? r.files.first;
    File? tmp;
    if (r.tool.id == 'video.burn-subtitles') {
      // Un seul fichier part au serveur : la piste de sous-titres est d'abord ajoutée à la vidéo, ici.
      _setPhase('running');
      final srt = r.files.where((x) => x.mime == _srt).firstOrNull;
      if (srt != null) {
        final base = baseName(f.name);
        final v = await media.addSubtitleTrack(f, srt.file, dir, base, _onProgress, () => _cancel, mkv: true);
        tmp = v.file;
        f = InFile(v.file, v.name, v.mime, 'mkv');
      } else if (!(await media.probe(f.file.path)).subtitles) {
        throw ToolError('no_subtitles');
      }
      _setPhase('upload');
    }
    try {
      final out = await _upload(r, f, dir);
      if (r.tool.id != 'archive.extract') return [out];
      // Le serveur rend un ZIP : on l'ouvre ici, comme les archives traitées sur l'appareil.
      _setPhase('running');
      final files = await archive.extract(InFile(out.file, out.name, 'application/zip', 'zip'), dir, '${baseName(f.name)}_files', null);
      await out.file.delete();
      return files;
    } on ApiError catch (e) {
      if (e.code == 'archive_password') throw ToolError('${r.options['password'] ?? ''}'.isEmpty ? 'needPassword' : 'wrongPassword');
      rethrow;
    } finally {
      if (tmp != null && tmp.existsSync()) tmp.deleteSync();
    }
  }

  Future<OutFile> _upload(JobRequest r, InFile f, Directory dir) {
    final api = ref.read(apiProvider);
    final session = ref.read(sessionProvider.notifier);
    return _withReward(() async {
      final res = await api.runServerJob(
        tool: r.tool.id,
        input: f.file,
        mime: f.mime ?? 'application/octet-stream',
        options: r.options,
        outDir: dir,
        cancelled: () => _cancel,
        onUpdate: (phase, p, q) {
          if (!mounted) return;
          setState(() {
            _phase = phase;
            _progress = p;
            _queue = q;
          });
        },
      );
      _jobId = res.job.id;
      _expiresAt = res.job.download?['expiresAt'] as int?;
      unawaited(session.refresh());
      final name = fileName(res.file.path);
      return OutFile(res.file, name, mimeOf(name));
    });
  }

  bool _rewardWatched = false;

  bool get _showsAds {
    final me = ref.read(sessionProvider).me;
    return me == null || me.ads;
  }

  void _loadBanner() {
    final me = ref.read(sessionProvider).me;
    if (me != null && !me.ads) return;
    if (!Ads.instance.ready.value) return;
    _banner = Ads.instance.banner(AdSize.banner, () {
      if (mounted) setState(() => _bannerReady = true);
    });
  }

  // ---------- Actions ----------

  Future<void> _save(HistoryEntry e) async {
    final t = ref.read(tProvider);
    String path;
    String name;
    var mime = 'application/zip';
    if (e.outputs.length == 1) {
      path = e.outputs.first.path;
      name = e.outputs.first.name.split('/').last;
      mime = e.outputs.first.mime;
    } else {
      final dir = File(e.outputs.first.path).parent.path;
      final z = await archive.zipOutputs([for (final o in e.outputs) OutFile(File(o.path), o.name, o.mime)], '$dir/fileo_${e.id}.zip');
      path = z.path;
      name = 'fileo_${e.toolId.replaceAll('.', '-')}.zip';
    }
    // Avec le type, Android numérote avant l'extension quand le nom est déjà pris : « a (1).pdf ».
    final saved = await FlutterFileDialog.saveFile(params: SaveFileDialogParams(sourceFilePath: path, fileName: name, mimeTypesFilter: [mime]));
    if (saved != null && mounted) toast(context, t('result.saved', {'path': name}));
  }

  Future<void> _share(HistoryEntry e) async {
    await SharePlus.instance.share(ShareParams(files: [for (final o in e.outputs) XFile(o.path, mimeType: o.mime, name: o.name.split('/').last)]));
  }

  Future<void> _open(({String path, String name, String mime}) o) async {
    final r = await OpenFilex.open(o.path, type: o.mime);
    if (r.type != ResultType.done && mounted) toast(context, ref.read(tProvider)('errors.unsupported'));
  }

  Future<void> _deleteServer() async {
    final id = _jobId;
    if (id == null) return;
    try {
      await ref.read(apiProvider).deleteJob(id);
      setState(() => _deleted = true);
    } on Object catch (e) {
      if (mounted) toast(context, errorText(ref.read(tProvider), e));
    }
  }

  // ---------- Écrans ----------

  @override
  Widget build(BuildContext context) {
    final e = _entry;
    if (e != null) return _result(context, e);
    return _processing(context);
  }

  Widget _processing(BuildContext context) {
    final t = ref.watch(tProvider);
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final r = req!;
    final err = _error;
    final server = r.server;
    final pct = (_progress * 100).round();
    final aiServer = r.tool.engine == 'workers-ai';
    final phaseText = !server
        ? t('processing.running')
        : switch (_phase) {
            'upload' => t('processing.uploading'),
            'queued' => _queue != null ? t('processing.queue', {'n': _queue}) : t('processing.waiting'),
            'extract' => t('processing.extracting'),
            'audio' => t('processing.audio'),
            'ai' => t('processing.ai'),
            _ => t('processing.running'),
          };
    return PopScope(
      canPop: true,
      onPopInvokedWithResult: (_, _) => _cancel = true,
      child: Scaffold(
        appBar: AppBar(
          leading: IconButton(icon: const Icon(Icons.close_rounded), tooltip: t('common.close'), onPressed: () => context.pop()),
          title: Text(t('tools.${r.tool.id}.name')),
        ),
        body: Padding(
          padding: const EdgeInsets.all(24),
          child: err != null
              ? Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Icon(Icons.error_outline_rounded, size: 56, color: p.dangerInk),
                  const SizedBox(height: 16),
                  Text(errorText(t, err), style: tt.titleMedium, textAlign: TextAlign.center),
                  const SizedBox(height: 24),
                  FilledButton.icon(onPressed: _run, icon: const Icon(Icons.refresh_rounded), label: Text(t('common.retry'))),
                  const SizedBox(height: 8),
                  OutlinedButton(onPressed: () => context.pop(), child: Text(t('common.back'))),
                ])
              : Column(children: [
                  const Spacer(),
                  SizedBox(
                    width: 180, height: 180,
                    child: Stack(alignment: Alignment.center, children: [
                      SizedBox.expand(
                        child: CircularProgressIndicator(
                          value: _progress > 0 ? _progress : null,
                          strokeWidth: 10,
                          strokeCap: StrokeCap.round,
                          backgroundColor: p.surfaceHigh,
                        ),
                      ),
                      Column(mainAxisSize: MainAxisSize.min, children: [
                        Icon(toolIcon(r.tool.icon), color: p.primary, size: 32),
                        if (_progress > 0) Text('$pct %', style: tt.headlineSmall),
                      ]),
                    ]),
                  ),
                  const SizedBox(height: 28),
                  Text(phaseText, style: tt.titleLarge, textAlign: TextAlign.center),
                  if (_label != null) Text(_label!, style: tt.bodySmall),
                  const SizedBox(height: 16),
                  PrivacyBanner(
                    server: server,
                    text: aiServer
                        ? t(speechTools.contains(r.tool.id) ? 'tool.aiAudio' : 'tool.ai')
                        : server ? t('processing.server') : '${t('processing.local')} · ${t('processing.offline')}',
                  ),
                  const Spacer(),
                  Text(t('processing.noAds'), style: tt.bodySmall),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: () {
                      _cancel = true;
                      context.pop();
                    },
                    child: Text(t('processing.cancel')),
                  ),
                ]),
        ),
      ),
    );
  }

  Widget _result(BuildContext context, HistoryEntry e) {
    final t = ref.watch(tProvider);
    final lang = ref.watch(settingsProvider).lang;
    final catalog = ref.watch(catalogProvider);
    final me = ref.watch(sessionProvider).me;
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    final available = e.available;
    final single = e.outputs.length == 1;
    final outMime = e.outputs.isEmpty ? null : e.outputs.first.mime;
    final chain = single && available
        ? catalog.forMime(outMime).where((x) => x.id != e.toolId && x.maxFiles > 0).take(4).toList()
        : <Tool>[];
    final before = e.sizeBefore, after = e.sizeAfter;
    final pct = before != null && after != null && before > 0 ? ((after - before) * 100 / before).round() : 0;
    final gain = e.toolId.endsWith('compress') && pct <= -1 ? pct : null;
    final showAds = (me == null || me.ads) && !(me?.isPremium ?? false);

    return Scaffold(
      appBar: AppBar(
        leading: IconButton(icon: const Icon(Icons.close_rounded), tooltip: t('common.close'), onPressed: () => context.canPop() ? context.pop() : context.go('/')),
        title: Text(single ? t('result.ready') : t('result.readyMany', {'n': e.outputs.length})),
        actions: [Padding(padding: const EdgeInsetsDirectional.only(end: 12), child: RunBadge(server: !e.local, label: e.local ? t('result.local') : e.toolId.startsWith('ai.') ? t('badge.ai') : t('result.serverBadge')))],
      ),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 24), children: [
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(color: p.localBg, borderRadius: BorderRadius.circular(22)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(Icons.check_circle_rounded, color: p.localInk, size: 28),
              const SizedBox(width: 10),
              Expanded(child: Text(t('result.success'), style: tt.titleLarge?.copyWith(color: p.localInk))),
              if (gain != null)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(10)),
                  child: Text('$gain %', style: tt.labelLarge?.copyWith(color: p.localInk)),
                ),
            ]),
            const SizedBox(height: 10),
            Text(single ? e.outputs.first.name : t('common.files', {'n': e.outputs.length}), style: tt.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
            if (after != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Row(children: [
                  if (gain != null) ...[
                    Text(formatBytes(before!, lang), style: tt.bodyMedium?.copyWith(decoration: TextDecoration.lineThrough, color: p.muted)),
                    const SizedBox(width: 8),
                    Icon(Icons.arrow_forward_rounded, size: 16, color: p.muted),
                    const SizedBox(width: 8),
                  ],
                  Text(formatBytes(after, lang), style: tt.titleSmall?.copyWith(color: p.localInk)),
                ]),
              ),
          ]),
        ),
        const SizedBox(height: 14),
        if (_text != null && available) ...[
          _textCard(context, _text!),
          const SizedBox(height: 14),
        ],
        if (!available)
          Text(t('history.missing'), style: tt.bodyLarge)
        else ...[
          Row(children: [
            Expanded(child: _action(context, Icons.download_rounded, single ? t('result.save') : t('common.downloadAll'), () => _save(e), primary: true)),
            const SizedBox(width: 10),
            Expanded(child: _action(context, Icons.share_rounded, t('result.share'), () => _share(e))),
            if (single) ...[
              const SizedBox(width: 10),
              Expanded(child: _action(context, Icons.open_in_new_rounded, t('result.open'), () => _open(e.outputs.first))),
            ],
          ]),
          if (!single) ...[
            const SizedBox(height: 14),
            for (final o in e.outputs.take(100))
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Tile(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  onTap: () => _open(o),
                  child: Row(children: [
                    Icon(mimeIcon(o.mime), color: p.accent),
                    const SizedBox(width: 10),
                    Expanded(child: Text(o.name, maxLines: 1, overflow: TextOverflow.ellipsis)),
                    Text(formatBytes(fileSize(File(o.path)), lang), style: tt.bodySmall),
                  ]),
                ),
              ),
          ],
        ],
        if (!e.local && _jobId != null) ...[
          const SizedBox(height: 12),
          if (_deleted)
            Text(t('result.deleted'), style: tt.bodySmall)
          else
            TextButton.icon(onPressed: _deleteServer, icon: const Icon(Icons.delete_outline_rounded), label: Text(t('result.deleteNow'))),
          if (_expiresAt != null && !_deleted)
            Text(t('result.expires', {'time': TimeOfDay.fromDateTime(DateTime.fromMillisecondsSinceEpoch(_expiresAt!)).format(context)}), style: tt.bodySmall),
        ],
        if (chain.isNotEmpty) ...[
          SectionTitle(t('result.chain')),
          for (final c in chain)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: ToolRow(
                tool: c,
                t: t,
                onTap: () async {
                  final o = e.outputs.first;
                  final f = await inFileFrom(o.path, o.name);
                  if (context.mounted) context.pushReplacement('/tool/${c.id}', extra: [f]);
                },
              ),
            ),
        ],
        const SizedBox(height: 12),
        if (e.toolId == 'ai.ask' && req != null) ...[
          FilledButton.tonalIcon(onPressed: () => context.pop(), icon: const Icon(Icons.forum_rounded), label: Text(t('ai.askAgain'))),
          const SizedBox(height: 8),
        ],
        OutlinedButton.icon(
          onPressed: () => context.go('/'),
          icon: const Icon(Icons.add_rounded),
          label: Text(t('result.again')),
        ),
        if (showAds) ...[
          const SizedBox(height: 18),
          if (_bannerReady && _banner != null)
            Center(child: SizedBox(width: _banner!.size.width.toDouble(), height: _banner!.size.height.toDouble(), child: AdWidget(ad: _banner!)))
          else
            Tile(
              color: p.surfaceLow,
              onTap: () => context.push('/premium'),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(t('result.adLabel'), style: tt.labelSmall?.copyWith(color: p.muted)),
                    const SizedBox(height: 2),
                    Text('${t('premium.title')} · ${t('premium.headline')}', style: tt.titleSmall),
                  ]),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(color: p.accentContainer, borderRadius: BorderRadius.circular(12)),
                  child: Text(t('result.adSee'), style: TextStyle(color: p.onAccentContainer, fontWeight: FontWeight.w700)),
                ),
              ]),
            ),
        ],
      ]),
    );
  }

  /// Texte produit par un outil IA, sélectionnable, avec un bouton Copier.
  Widget _textCard(BuildContext context, String text) {
    final t = ref.watch(tProvider);
    final p = context.pal;
    final tt = Theme.of(context).textTheme;
    return Tile(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Text(t('result.text'), style: tt.titleMedium)),
          TextButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: text));
              if (context.mounted) toast(context, t('common.copied'));
            },
            icon: const Icon(Icons.content_copy_rounded, size: 18),
            label: Text(t('common.copy')),
          ),
        ]),
        const SizedBox(height: 6),
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 360),
          child: SingleChildScrollView(child: SelectableText(text, style: tt.bodyMedium, textDirection: _directionOf(text))),
        ),
        if (_truncated) ...[
          const SizedBox(height: 8),
          Text(
            t('ai.textLimit', {'n': ai.textLimitOf(_entry?.toolId ?? '')}),
            style: tt.bodySmall?.copyWith(color: p.muted),
          ),
        ],
      ]),
    );
  }

  Widget _action(BuildContext context, IconData icon, String label, VoidCallback onTap, {bool primary = false}) {
    final p = context.pal;
    return Tile(
      color: primary ? p.primary : null,
      border: !primary,
      padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
      onTap: onTap,
      child: Column(children: [
        Icon(icon, color: primary ? p.onPrimary : p.primary),
        const SizedBox(height: 6),
        Text(label, textAlign: TextAlign.center, maxLines: 2, style: TextStyle(fontWeight: FontWeight.w600, color: primary ? p.onPrimary : p.ink)),
      ]),
    );
  }
}

/// Sens d'écriture du texte produit (OCR, traduction) d'après son contenu, pas d'après la langue de l'interface :
/// un texte anglais reste de gauche à droite dans l'app en arabe.
TextDirection _directionOf(String text) {
  final rtl = RegExp(r'[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]').allMatches(text).length;
  final ltr = RegExp(r'[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0900-\u0DFF\u3040-\u30FF\u4E00-\u9FFF]').allMatches(text).length;
  return rtl > ltr ? TextDirection.rtl : TextDirection.ltr;
}
