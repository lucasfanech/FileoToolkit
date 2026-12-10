/// Réglages de compilation : `flutter build --dart-define=FILEO_API_URL=...`.
/// Les identifiants publicitaires par défaut sont ceux de test fournis par Google.
class Config {
  static const apiUrl = String.fromEnvironment('FILEO_API_URL', defaultValue: 'https://fileo-api.alpinecode.tech');
  static const siteUrl = String.fromEnvironment('FILEO_SITE_URL', defaultValue: 'https://fileo.alpinecode.tech');
  /// Identifiant client OAuth « Web » (serverClientId) : le jeton d'identité est vérifié par l'API.
  static const googleServerClientId = String.fromEnvironment('FILEO_GOOGLE_SERVER_CLIENT_ID', defaultValue: '865824813329-87qvanib5655n0kd94s72pp9sh1l4j5d.apps.googleusercontent.com');
  /// Clé web Firebase (publique) : connexion e-mail et mot de passe. Vide : option masquée.
  static const firebaseApiKey = String.fromEnvironment('FILEO_FIREBASE_API_KEY', defaultValue: 'AIzaSyAZlVVgAfOqP-Vg_4cFG3doOVsyQTA-Jjo');
  /// Clé publique RevenueCat pour Google Play (goog_...).
  static const revenueCatKey = String.fromEnvironment('FILEO_REVENUECAT_KEY', defaultValue: 'goog_mKaKvJQSRPSUDIiGgrVHVbmqIRL');
  // Blocs AdMob : ceux de Fileo en release, ceux de test de Google en debug (jamais de vraies pubs en développement).
  static const _release = bool.fromEnvironment('dart.vm.product');
  static const admobBanner = String.fromEnvironment('FILEO_ADMOB_BANNER',
      defaultValue: _release ? 'ca-app-pub-3147810181691109/9618174871' : 'ca-app-pub-3940256099942544/9214589741');
  static const admobInterstitial = String.fromEnvironment('FILEO_ADMOB_INTERSTITIAL',
      defaultValue: _release ? 'ca-app-pub-3147810181691109/3730268428' : 'ca-app-pub-3940256099942544/1033173712');
  static const admobRewarded = String.fromEnvironment('FILEO_ADMOB_REWARDED',
      defaultValue: _release ? 'ca-app-pub-3147810181691109/7505861900' : 'ca-app-pub-3940256099942544/5224354917');
  static const contactEmail = String.fromEnvironment('FILEO_CONTACT', defaultValue: 'contact@alpinecode.tech');
  static const version = '1.0.4';

  /// Taille maximale traitée sur l'appareil (Mo) : gratuit / Premium.
  static const localMaxMbFree = 500;
  static const localMaxMbPremium = 2048;
}

/// Page du site dans la langue de l'interface (anglais à la racine).
Uri sitePage(String lang, String path) => Uri.parse('${Config.siteUrl}/${lang == 'en' ? '' : '$lang/'}$path');
