import 'dart:convert';

import 'package:flutter/services.dart';

import '../engines/types.dart';

/// Catalogue partagé avec le site et l'API (packages/catalog/tools.json).
class ToolOption {
  ToolOption(this.key, Map<String, dynamic> j)
      : type = j['type'] as String,
        values = (j['values'] as List?)?.cast<String>() ?? const [],
        min = j['min'] as int?,
        max = j['max'] as int?,
        maxLength = j['maxLength'] as int?,
        def = j['default'];
  final String key;
  final String type;
  final List<String> values;
  final int? min;
  final int? max;
  final int? maxLength;
  final Object? def;
}

class Tool {
  Tool.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        family = j['family'] as String,
        execution = j['execution'] as String,
        enabled = j['enabled'] as bool,
        engine = j['engine'] as String?,
        access = j['access'] as String?,
        mimes = ((j['inputs'] as Map)['mime'] as List).cast<String>(),
        maxFiles = (j['inputs'] as Map)['maxFiles'] as int,
        outMime = (j['output'] as Map)['mime'] as String,
        outExt = (j['output'] as Map)['ext'] as String,
        options = [for (final e in (j['options'] as Map<String, dynamic>).entries) ToolOption(e.key, e.value as Map<String, dynamic>)],
        icon = j['icon'] as String? ?? 'bolt',
        slug = j['slug'] as String? ?? '',
        platforms = (j['platforms'] as List?)?.cast<String>(),
        popular = j['popular'] as bool? ?? false;

  final String id;
  final String family;
  final String execution;
  final bool enabled;
  final String? engine;
  final String? access;
  final List<String> mimes;
  final int maxFiles;
  final String outMime;
  final String outExt;
  final List<ToolOption> options;
  final String icon;
  final String slug;
  final List<String>? platforms;
  final bool popular;

  bool get isServerOnly => execution == 'server';
  bool get canUseServer => execution != 'local';
  bool get isAi => access == 'ai';
  bool get acceptsAll => mimes.contains('*/*');

  bool accepts(String? mime) {
    if (acceptsAll) return true;
    if (mime == null) return false;
    if (mimes.contains(mime)) return true;
    const alias = {
      'audio/wav': 'audio/x-wav', 'audio/mp4': 'audio/x-m4a', 'image/heif': 'image/heic', 'image/heic': 'image/heif',
      'application/zip': 'application/x-zip-compressed', 'application/vnd.rar': 'application/x-rar-compressed',
      'application/gzip': 'application/x-gzip', 'video/x-m4v': 'video/mp4', 'audio/aiff': 'audio/x-aiff',
    };
    return alias[mime] != null && mimes.contains(alias[mime]);
  }

  Map<String, Object?> defaults() => {for (final o in options) if (o.def != null) o.key: o.def};
}

class Catalog {
  Catalog(this.tools);
  final List<Tool> tools;

  static Future<Catalog> load() async {
    final j = jsonDecode(await rootBundle.loadString('assets/catalog/tools.json')) as Map<String, dynamic>;
    final all = [for (final t in j['tools'] as List) Tool.fromJson(t as Map<String, dynamic>)];
    return Catalog(all.where((t) => t.enabled && (t.platforms == null || t.platforms!.contains('android'))).toList());
  }

  Tool? byId(String id) => tools.where((t) => t.id == id).firstOrNull;
  List<Tool> family(String f) => tools.where((t) => t.family == f).toList();
  List<Tool> get popular => tools.where((t) => t.popular).toList();

  /// Outils compatibles avec un fichier, les plus pertinents d'abord.
  List<Tool> forMime(String? mime) => tools.where((t) => t.maxFiles > 0 && !t.acceptsAll && t.accepts(mime)).toList()
    ..sort((a, b) => (b.popular ? 1 : 0) - (a.popular ? 1 : 0));
}

const families = ['pdf', 'documents', 'scan', 'images', 'video', 'audio', 'archives', 'qr', 'utilities', 'ai'];

const _documentKind = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'text',
  'application/msword': 'text',
  'application/vnd.oasis.opendocument.text': 'text',
  'application/rtf': 'text',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'sheet',
  'application/vnd.ms-excel': 'sheet',
  'application/vnd.oasis.opendocument.spreadsheet': 'sheet',
  'text/csv': 'sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'slides',
  'application/vnd.ms-powerpoint': 'slides',
  'application/vnd.oasis.opendocument.presentation': 'slides',
};
const _documentTargets = {'text': ['docx', 'odt'], 'sheet': ['xlsx', 'ods', 'csv'], 'slides': ['pptx', 'odp']};

/// Formats de sortie possibles pour un document (même règle que le site) : un texte ne devient pas un tableur,
/// et le format d'origine n'est pas proposé.
List<String> documentTargets(String? mime) =>
    [for (final x in _documentTargets[_documentKind[mime]] ?? const <String>[]) if (mimeByExt[x] != mime) x];
