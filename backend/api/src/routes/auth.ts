import { Hono } from "hono";
import { list, type HonoEnv } from "../env";
import { rateLimit } from "../auth";
import { badRequest, forbidden, unauthorized } from "../lib/errors";
import { randomId } from "../lib/ids";
import { signSession, verifyGoogleIdToken, verifySession } from "../lib/jwt";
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
