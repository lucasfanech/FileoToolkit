import 'dart:io';
import 'dart:isolate';

import 'package:archive/archive_io.dart';

import 'types.dart';

/// Archives sur l'appareil : ZIP (création, extraction, mot de passe ZipCrypto/AES), TAR, GZ.

/// [password] : chiffrement AES-256 (7-Zip, WinRAR, Fileo ; pas l'Explorateur Windows).
Future<OutFile> zip(List<InFile> files, Directory dir, String name, String level, [String password = '']) async {
  final path = '${dir.path}/$name';
  final lv = switch (level) { 'store' => 0, 'max' => 9, _ => 6 };
  final used = <String>{};
  final entries = [
    for (final f in files) (f.file.path, _unique(f.name, used)),
  ];
  await Isolate.run(() async {
    final enc = ZipFileEncoder(password: password.isEmpty ? null : password)..create(path, level: lv);
    for (final e in entries) {
      await enc.addFile(File(e.$1), e.$2, lv);
    }
    await enc.close();
  });
  return OutFile(File(path), name, 'application/zip');
}

String _unique(String name, Set<String> used) {
  var n = name;
  var i = 2;
  while (!used.add(n)) {
    final dot = name.lastIndexOf('.');
    n = dot > 0 ? '${name.substring(0, dot)} ($i)${name.substring(dot)}' : '$name ($i)';
    i++;
  }
  return n;
}

/// RAR et 7z ne s'ouvrent pas sur l'appareil : le serveur en fait un ZIP, déballé ensuite ici.
bool needsServer(InFile f) => f.ext == 'rar' || f.ext == '7z';

/// Extrait dans `[dir]/<base>/` et renvoie les fichiers (chemins relatifs dans le nom).
Future<List<OutFile>> extract(InFile f, Directory dir, String base, String? password) async {
  final dest = Directory('${dir.path}/$base')..createSync(recursive: true);
  final ext = f.ext;
  final src = f.file.path;
  final pw = (password == null || password.isEmpty) ? null : password;
  final err = await Isolate.run(() async {
    try {
      final input = InputFileStream(src);
      Archive archive;
      if (ext == 'gz') {
        // ignore: prefer_const_constructors
        final out = OutputMemoryStream();
        const GZipDecoder().decodeStream(input, out);
        final bytes = out.getBytes();
        final isTar = bytes.length > 262 && String.fromCharCodes(bytes.sublist(257, 262)) == 'ustar';
        if (isTar) {
          archive = TarDecoder().decodeBytes(bytes);
        } else {
          final name = src.split('/').last.replaceAll(RegExp(r'\.gz$', caseSensitive: false), '');
          archive = Archive()..add(ArchiveFile.bytes(name.isEmpty ? 'file' : name, bytes));
        }
      } else if (ext == 'tar') {
        archive = TarDecoder().decodeStream(input);
      } else {
        archive = ZipDecoder().decodeStream(input, password: pw);
      }
      await extractArchiveToDisk(archive, dest.path);
      await input.close();
      return null;
    } on ArchivePasswordException {
      return pw == null ? 'needPassword' : 'wrongPassword';
    } on Object {
      return 'unprocessable_file';
    }
  });
  if (err != null) throw ToolError(err);
  final out = <OutFile>[];
  for (final e in dest.listSync(recursive: true)) {
    if (e is File) {
      final rel = e.path.substring(dest.path.length + 1);
      out.add(OutFile(e, rel, mimeOf(rel)));
    }
  }
  if (out.isEmpty) throw ToolError('unprocessable_file');
  out.sort((a, b) => a.name.compareTo(b.name));
  return out;
}

/// Plusieurs résultats → un ZIP (« Tout enregistrer »).
Future<File> zipOutputs(List<OutFile> files, String path) async {
  final entries = [for (final f in files) (f.file.path, f.name)];
  await Isolate.run(() async {
    final enc = ZipFileEncoder()..create(path);
    for (final e in entries) {
      await enc.addFile(File(e.$1), e.$2);
    }
    await enc.close();
  });
  return File(path);
}
