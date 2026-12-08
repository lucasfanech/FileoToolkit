import { createMiddleware } from "hono/factory";
import type { HonoEnv } from "./env";
import { unauthorized } from "./lib/errors";
import { verifySession } from "./lib/jwt";

/** Exige un jeton de session « Authorization: Bearer … ». */
export const requireUser = createMiddleware<HonoEnv>(async (c, next) => {
  const h = c.req.header("authorization");
  const token = h?.startsWith("Bearer ") ? h.slice(7) : undefined;
  if (!token) throw unauthorized();
  const claims = await verifySession(c.env.SESSION_SECRET, token);
  if (!claims) throw unauthorized("Session expirée ou invalide");
  c.set("user", { id: claims.sub, kind: claims.kind });
  await next();
});

/** Limite de débit par utilisateur (ou par IP avant connexion). */
export const rateLimit = (binding: "RL_API" | "RL_AUTH") =>
  createMiddleware<HonoEnv>(async (c, next) => {
    const key = c.get("user")?.id ?? c.req.header("cf-connecting-ip") ?? "anon";
    const { success } = await c.env[binding].limit({ key });
    if (!success) return c.json({ error: { code: "rate_limited", message: "Trop de requêtes, réessayez dans une minute." } }, 429);
    await next();
  });
