import 'package:fileo/core/api.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('avancement d’une tâche serveur : 0 à 100 reçu, 0 à 1 affiché', () {
    expect([for (final p in [null, 0, 5, 50, 100, 140]) jobRatio(p)], [0, 0, .05, .5, 1, 1]);
    expect(JobView({'id': 'a', 'progress': 5}).progress, .05);
  });
}
