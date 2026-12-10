-- Connexion e-mail et mot de passe (Firebase Auth). Ces comptes gardent kind = 'google' (« compte connecté ») :
-- seul l'identifiant change. firebase_uid est l'identifiant stable du compte Firebase.
ALTER TABLE users ADD COLUMN firebase_uid TEXT;
CREATE UNIQUE INDEX users_firebase_uid ON users (firebase_uid) WHERE firebase_uid IS NOT NULL;
