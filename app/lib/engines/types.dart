import 'dart:io';

/// Erreur affichable : [code] correspond à une clé `errors.<code>` des traductions.
class ToolError implements Exception {
  ToolError(this.code, [this.params = const {}]);
  final String code;
  final Map<String, Object?> params;
  @override
  String toString() => 'ToolError($code)';
}

class OutFile {
  OutFile(this.file, this.name, this.mime);
  final File file;
  final String name;
  final String mime;
}

typedef Progress = void Function(double ratio, [String? label]);

/// Fichier d'entrée : chemin local, nom d'origine et type réel détecté.
class InFile {
  InFile(this.file, this.name, this.mime, this.ext);
  final File file;
  final String name;
  final String? mime;
  final String ext;
}

/// Options propres à certains outils (ordre des pages, sélection, signature, contenu QR).
typedef Extra = Map<String, Object?>;

const mimeByExt = {
  'pdf': 'application/pdf', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp',
  'gif': 'image/gif', 'bmp': 'image/bmp', 'tiff': 'image/tiff', 'ico': 'image/x-icon', 'avif': 'image/avif',
  'heic': 'image/heic', 'svg': 'image/svg+xml', 'zip': 'application/zip', 'json': 'application/json', 'txt': 'text/plain',
  'mp4': 'video/mp4', 'mov': 'video/quicktime', 'mkv': 'video/x-matroska', 'webm': 'video/webm', 'avi': 'video/x-msvideo',
  'mp3': 'audio/mpeg', 'aac': 'audio/aac', 'm4a': 'audio/mp4', 'wav': 'audio/wav', 'flac': 'audio/flac', 'ogg': 'audio/ogg',
  'opus': 'audio/opus',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'odt': 'application/vnd.oasis.opendocument.text', 'ods': 'application/vnd.oasis.opendocument.spreadsheet',
  'odp': 'application/vnd.oasis.opendocument.presentation', 'csv': 'text/csv', 'md': 'text/markdown', 'srt': 'application/x-subrip',
};

String mimeOf(String name) => mimeByExt[name.split('.').last.toLowerCase()] ?? 'application/octet-stream';
