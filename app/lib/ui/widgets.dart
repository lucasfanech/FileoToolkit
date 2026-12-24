// ignore_for_file: deprecated_member_use
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../core/api.dart';
import '../core/catalog.dart';
import '../core/i18n.dart';
import '../core/sniff.dart';
import '../engines/types.dart';
import 'theme.dart';

const _icons = <String, IconData>{
  'auto_stories': Icons.auto_stories_rounded, 'background_replace': Icons.wallpaper_rounded, 'badge': Icons.badge_rounded,
  'branding_watermark': Icons.branding_watermark_rounded, 'call_merge': Icons.call_merge_rounded, 'call_split': Icons.call_split_rounded,
  'compress': Icons.compress_rounded, 'content_cut': Icons.content_cut_rounded, 'crop_rotate': Icons.crop_rotate_rounded,
  'description': Icons.description_rounded, 'document_scanner': Icons.document_scanner_rounded, 'folder_zip': Icons.folder_zip_rounded,
  'format_list_numbered': Icons.format_list_numbered_rounded, 'gif_box': Icons.gif_box_rounded, 'graphic_eq': Icons.graphic_eq_rounded,
  'image': Icons.image_rounded, 'info': Icons.info_rounded, 'location_off': Icons.location_off_rounded, 'lock': Icons.lock_rounded,
  'lock_open': Icons.lock_open_rounded, 'movie': Icons.movie_rounded, 'music_note': Icons.music_note_rounded,
  'photo_library': Icons.photo_library_rounded, 'photo_size_select_large': Icons.photo_size_select_large_rounded,
  'picture_as_pdf': Icons.picture_as_pdf_rounded, 'qr_code_2': Icons.qr_code_2_rounded, 'qr_code_scanner': Icons.qr_code_scanner_rounded,
  'signature': Icons.draw_rounded, 'unarchive': Icons.unarchive_rounded, 'video_settings': Icons.video_settings_rounded,
  'view_module': Icons.view_module_rounded, 'volume_off': Icons.volume_off_rounded,
  'text_fields': Icons.text_fields_rounded, 'summarize': Icons.summarize_rounded, 'translate': Icons.translate_rounded,
  'subtitles': Icons.subtitles_rounded,
  'article': Icons.article_rounded, 'find_in_page': Icons.find_in_page_rounded, 'border_color': Icons.border_color_rounded,
  'layers': Icons.layers_rounded, 'edit_note': Icons.edit_note_rounded, 'swap_horiz': Icons.swap_horiz_rounded,
  'raw_on': Icons.raw_on_rounded, 'blur_on': Icons.blur_on_rounded, 'grid_on': Icons.grid_on_rounded,
  'rotate_90_degrees_cw': Icons.rotate_90_degrees_cw_rounded, 'speed': Icons.speed_rounded, 'crop': Icons.crop_rounded,
  'video_library': Icons.video_library_rounded, 'queue_music': Icons.queue_music_rounded, 'equalizer': Icons.equalizer_rounded,
  'forum': Icons.forum_rounded, 'receipt_long': Icons.receipt_long_rounded, 'closed_caption': Icons.closed_caption_rounded,
  'mic': Icons.mic_rounded, 'spellcheck': Icons.spellcheck_rounded, 'edit_document': Icons.edit_document,
  'movie_edit': Icons.movie_edit,
};

IconData toolIcon(String name) => _icons[name] ?? Icons.bolt_rounded;

const familyIcons = <String, IconData>{
  'pdf': Icons.picture_as_pdf_rounded, 'documents': Icons.description_rounded, 'scan': Icons.document_scanner_rounded, 'images': Icons.image_rounded,
  'video': Icons.movie_rounded, 'audio': Icons.graphic_eq_rounded, 'archives': Icons.folder_zip_rounded,
  'qr': Icons.qr_code_2_rounded, 'utilities': Icons.info_rounded, 'ai': Icons.auto_awesome_rounded,
};

/// Couleurs des tuiles par famille (fond, encre).
(Color, Color) familyColors(BuildContext c, String family) {
  final p = c.pal;
  return switch (family) {
    'pdf' => (p.accentContainer, p.onAccentContainer),
    'scan' || 'images' => (p.primaryContainer, p.onPrimaryContainer),
    _ => (p.surfaceHigh, p.ink),
  };
}

IconData mimeIcon(String? mime) {
  if (mime == null) return Icons.insert_drive_file_rounded;
  if (mime == 'application/pdf') return Icons.picture_as_pdf_rounded;
  if (mime.startsWith('image/')) return Icons.image_rounded;
  if (mime.startsWith('video/')) return Icons.movie_rounded;
  if (mime.startsWith('audio/')) return Icons.graphic_eq_rounded;
  if (mime.contains('zip') || mime.contains('rar') || mime.contains('7z') || mime.contains('tar') || mime.contains('gzip')) return Icons.folder_zip_rounded;
  if (mime.startsWith('text/')) return Icons.notes_rounded;
  return Icons.description_rounded;
}

/// Badge « Sur l'appareil » / « Serveur 1 h ».
class RunBadge extends StatelessWidget {
  const RunBadge({super.key, required this.server, required this.label, this.short = false});
  final bool server;
  final String label;
  final bool short;
  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: server ? p.serverBg : p.localBg, borderRadius: BorderRadius.circular(8)),
      child: Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: server ? p.serverInk : p.localInk)),
    );
  }
}

RunBadge toolBadge(Strings t, Tool tool, {bool short = true}) {
  final server = tool.isServerOnly;
  final label = server
      ? t(short ? 'badge.serverShort' : 'badge.server')
      : tool.canUseServer
          ? t('badge.localOrServer')
          : t(short ? 'badge.localShort' : 'badge.local');
  return RunBadge(server: server, label: label);
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 20, 4, 10),
        child: Row(children: [
          Expanded(child: Text(text, style: Theme.of(context).textTheme.titleLarge)),
          ?trailing,
        ]),
      );
}

/// Bandeau « Traité sur votre appareil · Aucun envoi serveur ».
class PrivacyBanner extends StatelessWidget {
  const PrivacyBanner({super.key, required this.server, required this.text});
  final bool server;
  final String text;
  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(color: server ? p.serverBg : p.localBg, borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        Icon(server ? Icons.cloud_sync_rounded : Icons.verified_user_rounded, size: 20, color: server ? p.serverInk : p.localInk),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: server ? p.serverInk : p.localInk))),
      ]),
    );
  }
}

/// Carte cliquable aux coins arrondis.
class Tile extends StatelessWidget {
  const Tile({super.key, required this.child, this.onTap, this.color, this.padding = const EdgeInsets.all(16), this.border = true, this.radius = 18});
  final Widget child;
  final VoidCallback? onTap;
  final Color? color;
  final EdgeInsets padding;
  final bool border;
  final double radius;
  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    return Material(
      color: color ?? p.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius), side: border ? BorderSide(color: p.outline) : BorderSide.none),
      clipBehavior: Clip.antiAlias,
      child: InkWell(onTap: onTap, child: Padding(padding: padding, child: child)),
    );
  }
}

class ToolRow extends StatelessWidget {
  const ToolRow({super.key, required this.tool, required this.t, required this.onTap, this.highlight = false});
  final Tool tool;
  final Strings t;
  final VoidCallback onTap;
  final bool highlight;
  @override
  Widget build(BuildContext context) {
    final p = context.pal;
    final (bg, fg) = familyColors(context, tool.family);
    return Tile(
      onTap: onTap,
      color: highlight ? p.primaryContainer : null,
      border: !highlight,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(children: [
        Container(
          width: 42, height: 42,
          decoration: BoxDecoration(color: highlight ? p.primary : bg, borderRadius: BorderRadius.circular(12)),
          child: Icon(toolIcon(tool.icon), color: highlight ? p.onPrimary : fg, size: 22),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(t('tools.${tool.id}.name'), style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
            const SizedBox(height: 2),
            Text(t('tools.${tool.id}.desc'), style: Theme.of(context).textTheme.bodySmall, maxLines: 2, overflow: TextOverflow.ellipsis),
          ]),
        ),
        const SizedBox(width: 8),
        if (highlight) Icon(Icons.chevron_right_rounded, color: p.onPrimaryContainer) else toolBadge(t, tool),
      ]),
    );
  }
}

// ---------- Fichiers ----------

Future<InFile> inFileFrom(String path, [String? name]) async {
  final f = File(path);
  final n = name ?? fileName(path);
  final k = await sniffFile(f);
  final ext = k?.ext ?? (n.contains('.') ? n.split('.').last.toLowerCase() : '');
  return InFile(f, n, k?.mime, ext);
}

Future<List<InFile>> pickFiles({bool multiple = true, FileType type = FileType.any}) async {
  final List<PlatformFile> picked;
  if (multiple) {
    picked = await FilePicker.pickFiles(type: type);
  } else {
    final one = await FilePicker.pickFile(type: type);
    picked = one == null ? [] : [one];
  }
  final out = <InFile>[];
  for (final p in picked) {
    if (p.path != null) out.add(await inFileFrom(p.path!, p.name));
  }
  return out;
}

String errorText(Strings t, Object e) {
  if (e is ToolError) {
    final key = 'errors.${e.code}';
    if (t.has(key)) return t(key, e.params);
    if (e is ApiError && e.code.startsWith('images_budget')) return t('errors.images_budget');
  }
  return t('errors.generic');
}

void toast(BuildContext context, String msg) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg)));
}
