/**
 * Pages légales, en français et en anglais (cahier des charges). Les autres langues affichent l'anglais.
 */
export type LegalSlug = "privacy" | "terms" | "legal-notice" | "cookies" | "about" | "contact" | "delete-account";
export const LEGAL_SLUGS: LegalSlug[] = ["privacy", "terms", "legal-notice", "cookies", "about", "contact", "delete-account"];
interface Page { title: string; html: string }

const updated = { fr: "Dernière mise à jour : 8 décembre 2026", en: "Last updated: December 8, 2026" };

export const LEGAL: Record<"fr" | "en", Record<LegalSlug, Page>> = {
  fr: {
    privacy: {
      title: "Politique de confidentialité",
      html: `<p>${updated.fr}</p>
<p>Fileo Toolkit traite le moins de données possible, le moins longtemps possible. Cette politique s'applique au site fileo.alpinecode.tech et à l'application Android Fileo Toolkit.</p>
<h2>Outils traités sur votre appareil</h2>
<p>La plupart des outils (PDF, images, QR codes, archives, audio, vidéo courte) fonctionnent entièrement dans votre navigateur ou sur votre téléphone. Vos fichiers ne sont jamais envoyés : nous n'y avons pas accès.</p>
<h2>Outils traités sur nos serveurs</h2>
<p>Certains outils (Word, Excel ou PowerPoint vers PDF, compression forte, vidéos lourdes, suppression d'arrière-plan) envoient le fichier sur nos serveurs, situés dans l'Union européenne. Le fichier est envoyé chiffré (TLS), traité dans un conteneur isolé sans accès réseau, puis supprimé automatiquement sous 1 heure. Le fichier d'origine est effacé dès la fin du traitement. Personne ne lit vos fichiers, et ils ne servent jamais à entraîner une intelligence artificielle. Le nom de vos fichiers n'est pas conservé.</p>
<h2>Données traitées</h2>
<ul>
<li><strong>Fichiers envoyés au serveur</strong> : exécuter le traitement demandé (exécution du contrat). Conservation : 1 heure au plus.</li>
<li><strong>Compte</strong> (identifiant Google, adresse e-mail) : synchroniser l'abonnement Premium entre vos appareils (exécution du contrat). Conservation : jusqu'à la suppression du compte. Les comptes invités inactifs sont supprimés après 90 jours.</li>
<li><strong>Abonnement et factures</strong> : facturation (obligation légale). Conservation : 10 ans.</li>
<li><strong>Journaux techniques</strong> (adresse IP tronquée, outil, durée, code d'erreur ; jamais le contenu) : sécurité et lutte contre les abus (intérêt légitime). Conservation : 30 jours.</li>
<li><strong>Statistiques d'usage</strong> : agrégées et sans identifiant.</li>
<li><strong>Identifiant publicitaire</strong> : publicité personnalisée, uniquement avec votre consentement, modifiable à tout moment dans les réglages.</li>
</ul>
<h2>Sous-traitants</h2>
<p>Cloudflare (hébergement du site, de l'API et du stockage temporaire, région UE), Hostinger (serveur de traitement, UE), Google (connexion, publicité AdMob et AdSense, Google Play), RevenueCat et Stripe (abonnements). Des contrats de sous-traitance sont signés avec chacun.</p>
<h2>Vos droits</h2>
<p>Vous pouvez accéder à vos données, les rectifier, les effacer, vous opposer à un traitement ou demander leur portabilité. Vous pouvez supprimer votre compte à tout moment depuis l'application ou la page Compte du site. Contact : <a href="mailto:contact@alpinecode.tech">contact@alpinecode.tech</a>. Vous pouvez aussi saisir la CNIL (cnil.fr).</p>`,
    },
    terms: {
      title: "Conditions d'utilisation",
      html: `<p>${updated.fr}</p>
<h2>Objet</h2><p>Fileo Toolkit propose des outils pour convertir, compresser, assembler, signer, scanner et analyser des fichiers, sur le web et sur Android.</p>
<h2>Usage autorisé</h2><p>Vous vous engagez à n'utiliser le service qu'avec des fichiers dont vous avez les droits, dans le respect de la loi. Il est interdit de contourner une protection (DRM), d'abuser des outils serveur ou d'automatiser leur usage sans accord.</p>
<h2>Quotas</h2><p>Les outils locaux sont gratuits et sans limite quotidienne. Les outils serveur sont soumis à un quota quotidien en gratuit (1 traitement sans compte, 3 avec un compte Google), extensible par une publicité récompensée dans l'application. Le Premium lève ces limites dans le cadre d'un usage raisonnable.</p>
<h2>Abonnement</h2><p>Le Premium est proposé au mois, à l'année ou à vie. Sur Android, il est facturé par Google Play ; sur le web, par Stripe. Vous pouvez résilier à tout moment : l'accès reste ouvert jusqu'à la fin de la période payée. Le droit de rétractation de 14 jours s'applique dans les conditions prévues par la loi.</p>
<h2>Responsabilité</h2><p>Nous faisons le maximum pour fournir des résultats fidèles, mais ne garantissons pas l'absence d'erreur. Conservez une copie de vos fichiers d'origine. Notre responsabilité est limitée aux dommages directs et prévisibles.</p>
<h2>Droit applicable</h2><p>Ces conditions sont soumises au droit français. En cas de litige, une solution amiable sera recherchée avant toute action ; à défaut, les tribunaux français sont compétents.</p>`,
    },
    "legal-notice": {
      title: "Mentions légales",
      html: `<p><strong>Éditeur</strong> : Alpine Code</p>
<p><strong>Contact</strong> : <a href="mailto:contact@alpinecode.tech">contact@alpinecode.tech</a></p>
<p><strong>Hébergement du site et de l'API</strong> : Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, États-Unis ; données stockées dans l'Union européenne.</p>
<p><strong>Serveur de traitement</strong> : Hostinger International Ltd., 61 Lordou Vironos Street, 6023 Larnaca, Chypre ; serveur situé dans l'Union européenne.</p>`,
    },
    cookies: {
      title: "Cookies",
      html: `<p>${updated.fr}</p>
<h2>Cookies et stockage essentiels</h2><p>Session de connexion, langue, choix de cookies, outils récents : stockés dans votre navigateur (localStorage), nécessaires au fonctionnement, sans consentement requis.</p>
<h2>Sécurité</h2><p>Cloudflare Turnstile protège la création de session invitée contre les robots.</p>
<h2>Publicité</h2><p>La version gratuite est financée par une publicité discrète (Google AdSense sur le web). Les cookies publicitaires ne sont déposés qu'avec votre accord ; sans accord, seules des publicités non personnalisées sont affichées. Vous pouvez changer d'avis à tout moment depuis la page Compte, rubrique « Consentement publicitaire ».</p>`,
    },
    about: {
      title: "À propos",
      html: `<p>Fileo Toolkit réunit en un seul endroit les manipulations de fichiers du quotidien : PDF, images, vidéos, audio, archives et QR codes. Notre principe : traiter vos fichiers sur votre appareil chaque fois que c'est possible. C'est plus rapide, et vos fichiers restent chez vous.</p>
<p>Quand un traitement demande plus de puissance (documents Office, compression forte, vidéos lourdes), il passe par nos serveurs européens et le fichier est supprimé sous 1 heure.</p>`,
    },
    contact: {
      title: "Contact",
      html: `<p>Une question, un fichier mal converti, une idée d'outil ? Écrivez-nous : <a href="mailto:contact@alpinecode.tech">contact@alpinecode.tech</a>.</p><p>Pour exercer vos droits sur vos données, précisez l'adresse de votre compte.</p>`,
    },
    "delete-account": {
      title: "Supprimer votre compte Fileo",
      html: `<p>Cette page explique comment supprimer votre compte Fileo Toolkit (application Android Fileo Toolkit, éditée par Alpine Code, et site fileo.alpinecode.tech) et ce que deviennent vos données.</p>
<h2>Depuis l'application Android</h2>
<ol class="list-decimal ps-6 space-y-2"><li>Ouvrez Fileo Toolkit, puis l'onglet <strong>Réglages</strong>.</li><li>Touchez <strong>Supprimer mon compte</strong>.</li><li>Confirmez. La suppression est immédiate.</li></ol>
<h2>Depuis le site</h2>
<p>Connectez-vous sur la page <a href="/fr/account/">Compte</a>, puis cliquez sur <strong>Supprimer mon compte</strong> et confirmez.</p>
<h2>Sans accès à l'application</h2>
<p>Écrivez à <a href="mailto:contact@alpinecode.tech?subject=Suppression%20de%20compte%20Fileo">contact@alpinecode.tech</a> depuis l'adresse e-mail de votre compte Google, avec pour objet « Suppression de compte Fileo ». Nous supprimons le compte sous 30 jours et vous le confirmons par e-mail.</p>
<h2>Données supprimées</h2>
<ul><li>Votre compte : identifiant Google et adresse e-mail.</li><li>Vos crédits, compteurs d'utilisation et droits Premium associés au compte.</li><li>Les fichiers éventuellement encore sur nos serveurs (ils sont de toute façon effacés sous 1 heure).</li></ul>
<h2>Données conservées</h2>
<ul><li>Les factures et l'historique d'achat, 10 ans, pour respecter nos obligations comptables.</li><li>Les journaux techniques anonymisés, 30 jours au plus.</li></ul>
<p>Supprimer le compte ne résilie pas un abonnement Google Play : résiliez-le aussi dans Google Play, rubrique Paiements et abonnements. L'historique et les favoris stockés sur votre appareil disparaissent quand vous désinstallez l'application.</p>`,
    },
  },
  en: {
    privacy: {
      title: "Privacy policy",
      html: `<p>${updated.en}</p>
<p>Fileo Toolkit processes as little data as possible, for as short a time as possible. This policy covers the fileo.alpinecode.tech website and the Fileo Toolkit Android app.</p>
<h2>Tools processed on your device</h2>
<p>Most tools (PDF, images, QR codes, archives, audio, short videos) run entirely in your browser or on your phone. Your files are never uploaded: we have no access to them.</p>
<h2>Tools processed on our servers</h2>
<p>Some tools (Word, Excel or PowerPoint to PDF, strong compression, large videos, background removal) send the file to our servers in the European Union. The file is uploaded encrypted (TLS), processed in an isolated container with no network access, then deleted automatically within 1 hour. The original file is erased as soon as processing ends. Nobody reads your files and they are never used to train artificial intelligence. File names are not stored.</p>
<h2>Data we process</h2>
<ul>
<li><strong>Files sent to the server</strong>: to perform the requested task (contract). Kept: 1 hour at most.</li>
<li><strong>Account</strong> (Google ID, email address): to sync Premium across your devices (contract). Kept until you delete your account. Inactive guest accounts are deleted after 90 days.</li>
<li><strong>Subscriptions and invoices</strong>: billing (legal obligation). Kept: 10 years.</li>
<li><strong>Technical logs</strong> (truncated IP address, tool, duration, error code; never content): security and abuse prevention (legitimate interest). Kept: 30 days.</li>
<li><strong>Usage statistics</strong>: aggregated, without identifiers.</li>
<li><strong>Advertising ID</strong>: personalized ads, only with your consent, which you can change at any time in the settings.</li>
</ul>
<h2>Processors</h2>
<p>Cloudflare (website, API and temporary storage hosting, EU region), Hostinger (processing server, EU), Google (sign-in, AdMob and AdSense ads, Google Play), RevenueCat and Stripe (subscriptions). Data processing agreements are signed with each of them.</p>
<h2>Your rights</h2>
<p>You can access, correct or erase your data, object to processing or ask for portability. You can delete your account at any time from the app or the website's Account page. Contact: <a href="mailto:contact@alpinecode.tech">contact@alpinecode.tech</a>. You may also lodge a complaint with your data protection authority.</p>`,
    },
    terms: {
      title: "Terms of use",
      html: `<p>${updated.en}</p>
<h2>Service</h2><p>Fileo Toolkit provides tools to convert, compress, combine, sign, scan and inspect files, on the web and on Android.</p>
<h2>Acceptable use</h2><p>Only use the service with files you have the rights to, and in compliance with the law. Circumventing copy protection (DRM), abusing server tools or automating their use without permission is forbidden.</p>
<h2>Quotas</h2><p>On-device tools are free with no daily limit. Server tools have a daily free quota (1 task without an account, 3 with a Google account), which can be extended by a rewarded ad in the app. Premium removes these limits within fair use.</p>
<h2>Subscription</h2><p>Premium is offered monthly, yearly or for life. On Android it is billed by Google Play; on the web, by Stripe. You can cancel at any time: access stays open until the end of the paid period. The statutory 14-day withdrawal right applies where the law provides it.</p>
<h2>Liability</h2><p>We do our best to deliver faithful results but cannot guarantee they are error-free. Keep a copy of your original files. Our liability is limited to direct and foreseeable damage.</p>
<h2>Governing law</h2><p>These terms are governed by French law. Any dispute will first be settled amicably; failing that, French courts have jurisdiction.</p>`,
    },
    "legal-notice": {
      title: "Legal notice",
      html: `<p><strong>Publisher</strong>: Alpine Code</p>
<p><strong>Contact</strong>: <a href="mailto:contact@alpinecode.tech">contact@alpinecode.tech</a></p>
<p><strong>Website and API hosting</strong>: Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, USA; data stored in the European Union.</p>
<p><strong>Processing server</strong>: Hostinger International Ltd., 61 Lordou Vironos Street, 6023 Larnaca, Cyprus; server located in the European Union.</p>`,
    },
    cookies: {
      title: "Cookies",
      html: `<p>${updated.en}</p>
<h2>Essential cookies and storage</h2><p>Sign-in session, language, cookie choice, recent tools: stored in your browser (localStorage), needed for the service, no consent required.</p>
<h2>Security</h2><p>Cloudflare Turnstile protects guest session creation against bots.</p>
<h2>Advertising</h2><p>The free version is funded by discreet ads (Google AdSense on the web). Advertising cookies are only set with your consent; without it, only non-personalized ads are shown. You can change your mind at any time from the Account page, under “Ad consent”.</p>`,
    },
    about: {
      title: "About",
      html: `<p>Fileo Toolkit brings everyday file tasks together in one place: PDF, images, videos, audio, archives and QR codes. Our rule: process your files on your device whenever possible. It is faster, and your files stay with you.</p>
<p>When a task needs more power (Office documents, strong compression, large videos), it goes through our European servers and the file is deleted within 1 hour.</p>`,
    },
    contact: {
      title: "Contact",
      html: `<p>A question, a badly converted file, an idea for a tool? Write to us: <a href="mailto:contact@alpinecode.tech">contact@alpinecode.tech</a>.</p><p>To exercise your data rights, please include your account's email address.</p>`,
    },
    "delete-account": {
      title: "Delete your Fileo account",
      html: `<p>This page explains how to delete your Fileo Toolkit account (the Fileo Toolkit Android app, published by Alpine Code, and the fileo.alpinecode.tech website) and what happens to your data.</p>
<h2>From the Android app</h2>
<ol class="list-decimal ps-6 space-y-2"><li>Open Fileo Toolkit, then the <strong>Settings</strong> tab.</li><li>Tap <strong>Delete my account</strong>.</li><li>Confirm. Deletion is immediate.</li></ol>
<h2>From the website</h2>
<p>Sign in on the <a href="/account/">Account</a> page, click <strong>Delete my account</strong> and confirm.</p>
<h2>Without access to the app</h2>
<p>Email <a href="mailto:contact@alpinecode.tech?subject=Fileo%20account%20deletion">contact@alpinecode.tech</a> from your Google account's email address, with the subject “Fileo account deletion”. We delete the account within 30 days and confirm by email.</p>
<h2>Data deleted</h2>
<ul><li>Your account: Google identifier and email address.</li><li>Your credits, usage counters and Premium entitlements linked to the account.</li><li>Any files still on our servers (they are deleted within 1 hour anyway).</li></ul>
<h2>Data kept</h2>
<ul><li>Invoices and purchase history, for 10 years, to meet our accounting obligations.</li><li>Anonymized technical logs, for 30 days at most.</li></ul>
<p>Deleting the account does not cancel a Google Play subscription: cancel it in Google Play too, under Payments &amp; subscriptions. History and favorites stored on your device are removed when you uninstall the app.</p>`,
    },
  },
};
