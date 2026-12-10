import { Hono } from "hono";
import { list, type HonoEnv } from "../env";
import { rateLimit } from "../auth";
import { badRequest, forbidden, unauthorized } from "../lib/errors";
import { randomId } from "../lib/ids";
import { signSession, verifyFirebaseIdToken, verifyGoogleIdToken, verifySession } from "../lib/jwt";
import { verifyTurnstile } from "../lib/turnstile";

export const authRoutes = new Hono<HonoEnv>();
authRoutes.use("*", rateLimit("RL_AUTH"));

/**
 * Compte invité : sans e-mail, pour 1 traitement serveur par jour.
 * Sur le web, un jeton Turnstile est exigé. Sur Android, Play Integrity viendra en V2.
 */
authRoutes.post("/guest", async (c) => {
  const body = await c.req.json<{ turnstileToken?: string; platform?: "web" | "android" }>().catch(() => ({}) as { turnstileToken?: string; platform?: "web" | "android" });
  if (body.platform !== "android" && c.env.TURNSTILE_SECRET) {
    if (!body.turnstileToken) throw badRequest("turnstile_required", "Vérification anti-robot requise.");
    const ok = await verifyTurnstile(c.env.TURNSTILE_SECRET, body.turnstileToken, c.req.header("cf-connecting-ip"));
    if (!ok) throw forbidden("turnstile_failed", "Vérification anti-robot échouée.");
  }
  const id = randomId();
  const now = Date.now();
  await c.env.DB.prepare(`INSERT INTO users (id, kind, created_at, last_seen_at) VALUES (?1, 'guest', ?2, ?2)`).bind(id, now).run();
  return c.json({ token: await signSession(c.env.SESSION_SECRET, id, "guest", now), user: { id, kind: "guest" } }, 201);
});

/**
 * Connexion Google (Credential Manager sur Android, Google Identity Services sur le web).
 * Si un jeton invité est fourni, le compte invité est rattaché (ses droits et crédits sont gardés).
 */
authRoutes.post("/google", async (c) => {
  const body = await c.req.json<{ idToken?: string; guestToken?: string }>().catch(() => ({}) as { idToken?: string; guestToken?: string });
  if (!body.idToken) throw badRequest("id_token_required", "Jeton Google manquant.");
  const claims = await verifyGoogleIdToken(body.idToken, list(c.env.GOOGLE_CLIENT_IDS));
  if (!claims) throw unauthorized("Jeton Google invalide");
  const now = Date.now();

  const existing = await c.env.DB.prepare(`SELECT id FROM users WHERE google_sub = ?1`).bind(claims.sub).first<{ id: string }>();
  let userId: string;
  if (existing) {
    userId = existing.id;
    await c.env.DB.prepare(`UPDATE users SET email = ?2, last_seen_at = ?3 WHERE id = ?1`).bind(userId, claims.email ?? null, now).run();
  } else {
    const guest = body.guestToken ? await verifySession(c.env.SESSION_SECRET, body.guestToken) : null;
    const upgraded =
      guest?.kind === "guest" &&
      (
        await c.env.DB.prepare(`UPDATE users SET kind = 'google', google_sub = ?2, email = ?3, last_seen_at = ?4 WHERE id = ?1 AND kind = 'guest'`)
          .bind(guest.sub, claims.sub, claims.email ?? null, now)
          .run()
      ).meta.changes === 1;
    if (upgraded && guest) {
      userId = guest.sub;
    } else {
      userId = randomId();
      await c.env.DB.prepare(`INSERT INTO users (id, kind, google_sub, email, created_at, last_seen_at) VALUES (?1, 'google', ?2, ?3, ?4, ?4)`)
        .bind(userId, claims.sub, claims.email ?? null, now)
        .run();
    }
  }
  return c.json({ token: await signSession(c.env.SESSION_SECRET, userId, "google", now), user: { id: userId, kind: "google", email: claims.email ?? null } });
});

/**
 * Connexion e-mail et mot de passe : le client s'inscrit ou se connecte auprès de Firebase Auth,
 * puis échange le jeton d'identité Firebase contre une session Fileo. L'adresse doit être vérifiée
 * (lien envoyé par Firebase), ce qui bloque les comptes créés en masse avec de fausses adresses.
 * Un compte Google qui a la même adresse vérifiée est réutilisé (mêmes droits Premium).
 */
authRoutes.post("/firebase", async (c) => {
  const body = await c.req.json<{ idToken?: string; guestToken?: string }>().catch(() => ({}) as { idToken?: string; guestToken?: string });
  if (!body.idToken) throw badRequest("id_token_required", "Jeton manquant.");
  const claims = await verifyFirebaseIdToken(body.idToken, c.env.FIREBASE_PROJECT_ID);
  if (!claims) throw unauthorized("Jeton invalide");
  const email = claims.email?.toLowerCase() ?? null;
  if (!email || claims.email_verified !== true) throw forbidden("email_not_verified", "Confirmez d'abord votre adresse e-mail.");
  const now = Date.now();

  let userId: string | null =
    (await c.env.DB.prepare(`SELECT id FROM users WHERE firebase_uid = ?1`).bind(claims.sub).first<{ id: string }>())?.id ?? null;
  if (!userId) {
    // Même adresse vérifiée qu'un compte existant (Google ou autre) : on le rattache.
    const sameEmail = await c.env.DB.prepare(`SELECT id FROM users WHERE kind = 'google' AND lower(email) = ?1 AND firebase_uid IS NULL ORDER BY created_at LIMIT 1`)
      .bind(email)
      .first<{ id: string }>();
    if (sameEmail) {
      userId = sameEmail.id;
      await c.env.DB.prepare(`UPDATE users SET firebase_uid = ?2 WHERE id = ?1`).bind(userId, claims.sub).run();
    }
  }
  if (!userId) {
    const guest = body.guestToken ? await verifySession(c.env.SESSION_SECRET, body.guestToken) : null;
    const upgraded =
      guest?.kind === "guest" &&
      (
        await c.env.DB.prepare(`UPDATE users SET kind = 'google', firebase_uid = ?2, email = ?3, last_seen_at = ?4 WHERE id = ?1 AND kind = 'guest'`)
          .bind(guest.sub, claims.sub, email, now)
          .run()
      ).meta.changes === 1;
    if (upgraded && guest) {
      userId = guest.sub;
    } else {
      userId = randomId();
      await c.env.DB.prepare(`INSERT INTO users (id, kind, firebase_uid, email, created_at, last_seen_at) VALUES (?1, 'google', ?2, ?3, ?4, ?4)`)
        .bind(userId, claims.sub, email, now)
        .run();
    }
  }
  await c.env.DB.prepare(`UPDATE users SET email = ?2, last_seen_at = ?3 WHERE id = ?1`).bind(userId, email, now).run();
  return c.json({ token: await signSession(c.env.SESSION_SECRET, userId, "google", now), user: { id: userId, kind: "google", email } });
});
