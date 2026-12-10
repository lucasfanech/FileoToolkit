import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:google_mobile_ads/google_mobile_ads.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:purchases_flutter/purchases_flutter.dart';

import 'config.dart';
import '../engines/types.dart';

/// Connexion Google (Credential Manager) : le jeton d'identité est vérifié par l'API.
class GoogleAuth {
  static bool _ready = false;

  static Future<void> _init() async {
    if (_ready) return;
    await GoogleSignIn.instance.initialize(serverClientId: Config.googleServerClientId.isEmpty ? null : Config.googleServerClientId);
    _ready = true;
  }

  /// null si l'utilisateur annule.
  static Future<String?> idToken() async {
    await _init();
    try {
      final account = await GoogleSignIn.instance.authenticate();
      return account.authentication.idToken;
    } on GoogleSignInException catch (e) {
      debugPrint('Google Sign-In: ${e.code} ${e.description}');
      // Credential Manager renvoie aussi « canceled » quand la configuration OAuth est refusée
      // ([16] Account reauth failed, [10] DEVELOPER_ERROR) : ce n'est pas une annulation, on le dit.
      final d = (e.description ?? '').toLowerCase();
      final configError = d.contains('reauth') || d.contains('[16]') || d.contains('[10]') || d.contains('developer');
      if (!configError && (e.code == GoogleSignInExceptionCode.canceled || e.code == GoogleSignInExceptionCode.interrupted)) return null;
      throw ToolError('google_sign_in');
    }
  }

  static Future<void> signOut() async {
    try {
      await _init();
      await GoogleSignIn.instance.signOut();
    } on Object {
      // Rien à faire.
    }
  }
}

/// Abonnements Google Play via RevenueCat (même compte Fileo que le site).
class Purchasing {
  Purchasing._();
  static final instance = Purchasing._();
  bool _configured = false;
  String? _user;

  bool get available => Config.revenueCatKey.isNotEmpty;

  Future<void> _configure(String? userId) async {
    if (_configured || !available) return;
    final c = PurchasesConfiguration(Config.revenueCatKey)..appUserID = userId;
    await Purchases.configure(c);
    _configured = true;
    _user = userId;
  }

  Future<void> logIn(String userId) async {
    if (!available) return;
    try {
      if (!_configured) return await _configure(userId);
      if (_user == userId) return;
      await Purchases.logIn(userId);
      _user = userId;
    } on Object catch (e) {
      debugPrint('RevenueCat logIn: $e');
    }
  }

  Future<void> logOut() async {
    if (!_configured) return;
    try {
      await Purchases.logOut();
    } on Object {
      // Utilisateur anonyme : rien à faire.
    }
    _user = null;
  }

  /// Offres : clés « yearly », « monthly », « lifetime ».
  Future<Map<String, Package>> packages(String userId) async {
    await logIn(userId);
    if (!_configured) return {};
    final o = await Purchases.getOfferings();
    final cur = o.current;
    if (cur == null) return {};
    return {
      if (cur.annual != null) 'yearly': cur.annual!,
      if (cur.monthly != null) 'monthly': cur.monthly!,
      if (cur.lifetime != null) 'lifetime': cur.lifetime!,
    };
  }

  /// true = achat fait ; false = annulé.
  Future<bool> buy(Package p) async {
    try {
      await Purchases.purchase(PurchaseParams.package(p));
      return true;
    } on PlatformException catch (e) {
      if (PurchasesErrorHelper.getErrorCode(e) == PurchasesErrorCode.purchaseCancelledError) return false;
      rethrow;
    }
  }

  Future<void> restore() async {
    if (_configured) await Purchases.restorePurchases();
  }
}

/// Publicité : consentement UMP (RGPD), vidéo interstitielle après chaque traitement (comptes gratuits),
/// bannière sur l'écran de résultat, vidéo récompensée.
class Ads {
  Ads._();
  static final instance = Ads._();
  bool _started = false;
  final ready = ValueNotifier(false);

  Future<void> init() async {
    final done = Completer<void>();
    ConsentInformation.instance.requestConsentInfoUpdate(ConsentRequestParameters(), () async {
      await ConsentForm.loadAndShowConsentFormIfRequired((_) {});
      if (!done.isCompleted) done.complete();
    }, (_) {
      if (!done.isCompleted) done.complete();
    });
    await done.future.timeout(const Duration(seconds: 15), onTimeout: () {});
    await _start();
  }

  Future<void> _start() async {
    if (_started) return;
    if (!await ConsentInformation.instance.canRequestAds()) return;
    await MobileAds.instance.initialize();
    _started = true;
    ready.value = true;
  }

  Future<void> privacyOptions() async {
    await ConsentForm.showPrivacyOptionsForm((_) {});
    await _start();
  }

  BannerAd banner(AdSize size, void Function() onLoaded) => BannerAd(
        adUnitId: Config.admobBanner,
        size: size,
        request: const AdRequest(),
        listener: BannerAdListener(onAdLoaded: (_) => onLoaded(), onAdFailedToLoad: (ad, _) => ad.dispose()),
      )..load();

  InterstitialAd? _inter;
  Future<void>? _interLoading;

  /// Précharge la vidéo de fin de traitement (appelé au lancement du traitement).
  Future<void> preloadInterstitial() {
    if (_inter != null) return Future.value();
    return _interLoading ??= () async {
      await _start();
      if (!_started) return;
      final done = Completer<void>();
      await InterstitialAd.load(
        adUnitId: Config.admobInterstitial,
        request: const AdRequest(),
        adLoadCallback: InterstitialAdLoadCallback(
          onAdLoaded: (ad) {
            _inter = ad;
            done.complete();
          },
          onAdFailedToLoad: (_) => done.complete(),
        ),
      );
      await done.future.timeout(const Duration(seconds: 20), onTimeout: () {});
    }().whenComplete(() => _interLoading = null);
  }

  /// Montre la vidéo de fin de traitement si elle est prête (on attend au plus [wait] qu'elle se charge),
  /// puis rend la main à la fermeture. Ne bloque jamais le résultat si aucune pub n'est disponible.
  Future<void> showInterstitial({Duration wait = const Duration(seconds: 4)}) async {
    if (_inter == null) await preloadInterstitial().timeout(wait, onTimeout: () {});
    final ad = _inter;
    if (ad == null) return;
    _inter = null;
    final closed = Completer<void>();
    ad.fullScreenContentCallback = FullScreenContentCallback(
      onAdDismissedFullScreenContent: (a) {
        a.dispose();
        if (!closed.isCompleted) closed.complete();
      },
      onAdFailedToShowFullScreenContent: (a, _) {
        a.dispose();
        if (!closed.isCompleted) closed.complete();
      },
    );
    await ad.show();
    await closed.future;
  }

  /// Montre une vidéo récompensée. La récompense est vérifiée côté serveur (SSV) avec l'id Fileo.
  Future<bool> showRewarded(String userId) async {
    await _start();
    if (!_started) return false;
    final loaded = Completer<RewardedAd?>();
    await RewardedAd.load(
      adUnitId: Config.admobRewarded,
      request: const AdRequest(),
      rewardedAdLoadCallback: RewardedAdLoadCallback(onAdLoaded: loaded.complete, onAdFailedToLoad: (_) => loaded.complete(null)),
    );
    final ad = await loaded.future.timeout(const Duration(seconds: 20), onTimeout: () => null);
    if (ad == null) return false;
    await ad.setServerSideOptions(ServerSideVerificationOptions(userId: userId));
    final closed = Completer<void>();
    var earned = false;
    ad.fullScreenContentCallback = FullScreenContentCallback(
      onAdDismissedFullScreenContent: (a) {
        a.dispose();
        closed.complete();
      },
      onAdFailedToShowFullScreenContent: (a, _) {
        a.dispose();
        closed.complete();
      },
    );
    await ad.show(onUserEarnedReward: (_, _) => earned = true);
    await closed.future;
    return earned;
  }
}
