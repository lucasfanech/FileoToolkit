import 'dart:convert';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';

import 'state.dart';

/// Historique local : rien n'est envoyé, les résultats restent dans le dossier privé de l'app.
class HistoryEntry {
  HistoryEntry({required this.id, required this.toolId, required this.inputName, required this.outputs, required this.at, required this.local, this.sizeBefore, this.sizeAfter});
  factory HistoryEntry.fromJson(Map<String, dynamic> j) => HistoryEntry(
        id: j['id'] as String,
        toolId: j['tool'] as String,
        inputName: j['in'] as String? ?? '',
        outputs: [for (final o in j['out'] as List) (path: o['p'] as String, name: o['n'] as String, mime: o['m'] as String)],
        at: DateTime.fromMillisecondsSinceEpoch(j['at'] as int),
        local: j['local'] as bool? ?? true,
        sizeBefore: j['sb'] as int?,
        sizeAfter: j['sa'] as int?,
      );
  final String id;
  final String toolId;
  final String inputName;
  final List<({String path, String name, String mime})> outputs;
  final DateTime at;
  final bool local;
  final int? sizeBefore;
  final int? sizeAfter;

  bool get available => outputs.isNotEmpty && outputs.every((o) => File(o.path).existsSync());

  Map<String, Object?> toJson() => {
        'id': id, 'tool': toolId, 'in': inputName, 'at': at.millisecondsSinceEpoch, 'local': local, 'sb': sizeBefore, 'sa': sizeAfter,
        'out': [for (final o in outputs) {'p': o.path, 'n': o.name, 'm': o.mime}],
      };
}

class HistoryNotifier extends Notifier<List<HistoryEntry>> {
  static const _key = 'fileo.history';

  @override
  List<HistoryEntry> build() {
    final raw = ref.read(prefsProvider).getString(_key);
    if (raw == null) return const [];
    try {
      return [for (final j in jsonDecode(raw) as List) HistoryEntry.fromJson(j as Map<String, dynamic>)];
    } on Object {
      return const [];
    }
  }

  void _save() => ref.read(prefsProvider).setString(_key, jsonEncode([for (final e in state) e.toJson()]));

  void add(HistoryEntry e) {
    final list = [e, ...state];
    // 200 entrées au plus ; les plus anciennes et leurs fichiers partent.
    for (final old in list.skip(200)) {
      _deleteFiles(old);
    }
    state = list.take(200).toList();
    _save();
  }

  void remove(String id) {
    final e = state.where((x) => x.id == id).firstOrNull;
    if (e != null) _deleteFiles(e);
    state = state.where((x) => x.id != id).toList();
    _save();
  }

  void clear() {
    for (final e in state) {
      _deleteFiles(e);
    }
    state = const [];
    _save();
  }

  void _deleteFiles(HistoryEntry e) {
    if (e.outputs.isEmpty) return;
    final dir = File(e.outputs.first.path).parent;
    try {
      if (dir.path.contains('/results/')) dir.deleteSync(recursive: true);
    } on Object {
      // Déjà supprimé.
    }
  }
}

final historyProvider = NotifierProvider<HistoryNotifier, List<HistoryEntry>>(HistoryNotifier.new);

/// Dossier de travail d'une tâche (dans les fichiers privés de l'app).
Future<Directory> newJobDir(String id) async {
  final base = await getApplicationSupportDirectory();
  return Directory('${base.path}/results/$id')..createSync(recursive: true);
}
