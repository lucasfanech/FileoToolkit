import 'package:fileo/engines/ai.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';

void main() {
  test('texte d’un word/document.xml : paragraphes, tabulations, entités', () {
    const xml = '<w:document><w:body>'
        '<w:p><w:r><w:t>Bonjour</w:t></w:r><w:r><w:t xml:space="preserve"> le monde</w:t></w:r></w:p>'
        '<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B &amp; C &#233;</w:t><w:br/><w:t>fin</w:t></w:r></w:p>'
        '</w:body></w:document>';
    expect(docxXmlToText(xml), 'Bonjour le monde\nA\tB & C é\nfin\n');
  });

  test('nettoyage des espaces et lignes vides', () {
    expect(tidy('  a  \n\n\n\nb \t\n'), 'a\n\nb');
  });

  test('écriture ML Kit selon la langue, latin par défaut', () {
    expect(scriptFor('ja'), TextRecognitionScript.japanese);
    expect(scriptFor('zh'), TextRecognitionScript.chinese);
    expect(scriptFor('hi'), TextRecognitionScript.devanagiri);
    expect(scriptFor('ar'), TextRecognitionScript.latin);
    expect(scriptFor('fr'), TextRecognitionScript.latin);
  });
}
