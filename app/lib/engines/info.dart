import 'dart:io';

import '../core/sniff.dart';
import 'image.dart' as image;
import 'media.dart' as media;
import 'pdf.dart' as pdf;
import 'types.dart';

/// Infos fichier : type réel, taille, dimensions, durée, pages.
class FileInfo {
  FileInfo({required this.name, required this.size, required this.kind, required this.extension, required this.modified});
  final String name;
  final int size;
  final Sniffed? kind;
  final String extension;
  final DateTime modified;
  bool mismatch = false;
  int? width, height, pages;
  double? duration;
}

const _aliases = {
  'jpg': ['jpg', 'jpeg', 'jpe', 'jfif'], 'tiff': ['tif', 'tiff'], 'heic': ['heic', 'heif'], 'mp4': ['mp4', 'm4v'],
  'm4a': ['m4a', 'aac', 'mp4'], 'mov': ['mov', 'qt'], 'gz': ['gz', 'tgz'], 'docx': ['docx', 'docm'], 'mp3': ['mp3', 'mpga'],
};

Future<FileInfo> fileInfo(InFile f) async {
  final st = await f.file.stat();
  final kind = await sniffFile(f.file);
  final ext = f.name.contains('.') ? f.name.split('.').last.toLowerCase() : '';
  final info = FileInfo(name: f.name, size: st.size, kind: kind, extension: ext, modified: st.modified);
  if (kind != null && ext.isNotEmpty) info.mismatch = !(_aliases[kind.ext] ?? [kind.ext]).contains(ext);
  final mime = kind?.mime ?? '';
  try {
    if (mime.startsWith('image/')) {
      final im = await image.decode(InFile(f.file, f.name, mime, kind!.ext));
      info.width = im.width;
      info.height = im.height;
    } else if (mime.startsWith('video/') || mime.startsWith('audio/')) {
      info.duration = await media.durationOf(f.file.path);
    } else if (mime == 'application/pdf') {
      info.pages = await pdf.pageCount(f.file);
    }
  } on Object {
    // Infos de base seulement.
  }
  return info;
}

Future<File> metadataJson(String content, Directory dir, String name) async {
  final f = File('${dir.path}/$name');
  await f.writeAsString(content);
  return f;
}
