-- Fileo Toolkit : schéma initial D1.
-- Règle : le moins de données possible. Aucun nom de fichier d'origine, aucun contenu.

-- Comptes. Un invité est créé sans e-mail ; la connexion Google le complète.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,           -- aussi app_user_id RevenueCat
  kind          TEXT NOT NULL CHECK (kind IN ('guest', 'google')),
  google_sub    TEXT UNIQUE,
  email         TEXT,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL
);
CREATE INDEX users_guest_last_seen ON users (kind, last_seen_at);

-- Droits poussés par RevenueCat (Premium, à vie). expires_at NULL = sans fin.
CREATE TABLE entitlements (
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  entitlement_id  TEXT NOT NULL,
  product_id      TEXT,
  store           TEXT,
  expires_at      INTEGER,
  event_ts        INTEGER NOT NULL,         -- horodatage de l'événement, contre les arrivées dans le désordre
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, entitlement_id)
);

-- Idempotence du webhook RevenueCat (purgé après 30 jours).
CREATE TABLE revenuecat_events (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  received_at  INTEGER NOT NULL
);

-- Compteurs de quotas : par utilisateur, ou '_global' pour le budget Cloudflare Images.
-- period = 'AAAA-MM-JJ' ou 'AAAA-MM'.
CREATE TABLE usage_counters (
  owner   TEXT NOT NULL,
  period  TEXT NOT NULL,
  kind    TEXT NOT NULL,                    -- server_jobs, ai, images, rewards
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner, period, kind)
);

-- Crédits gagnés en regardant une pub récompensée (AdMob, vérifiés côté serveur).
CREATE TABLE reward_credits (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  source          TEXT NOT NULL,            -- admob
  transaction_id  TEXT NOT NULL UNIQUE,     -- anti-rejeu
  granted_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  consumed_at     INTEGER,
  job_id          TEXT
);
CREATE INDEX reward_credits_user ON reward_credits (user_id, consumed_at, expires_at);

-- Tâches serveur. Les fichiers vivent dans R2 sous in/<id>/ et out/<id>/.
CREATE TABLE jobs (
  id             TEXT PRIMARY KEY,
  user_id        TEXT REFERENCES users (id) ON DELETE SET NULL,
  tool_id        TEXT NOT NULL,
  engine         TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('awaiting_upload', 'queued', 'running', 'done', 'failed', 'expired')),
  progress       INTEGER NOT NULL DEFAULT 0,
  options_json   TEXT NOT NULL DEFAULT '{}',
  input_mime     TEXT NOT NULL,
  input_key      TEXT NOT NULL,
  input_size     INTEGER,
  output_key     TEXT,
  output_mime    TEXT,
  output_size    INTEGER,
  charge_json    TEXT,                      -- ce qui a été débité (quota ou crédit), rendu en cas d'échec
  error_code     TEXT,
  attempts       INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  queued_at      INTEGER,
  started_at     INTEGER,
  finished_at    INTEGER,
  expires_at     INTEGER NOT NULL,          -- après cette date, les fichiers sont supprimés
  purged_at      INTEGER
);
CREATE INDEX jobs_purge ON jobs (purged_at, expires_at);
CREATE INDEX jobs_user ON jobs (user_id, created_at);
CREATE INDEX jobs_created ON jobs (created_at);
