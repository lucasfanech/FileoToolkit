import { Hono } from "hono";
import type { HonoEnv } from "../env";
import { safeEqual } from "../lib/ids";
import { applyRevenueCatEvent, type RcEvent } from "../lib/revenuecat";

export const webhookRoutes = new Hono<HonoEnv>();

/** Webhook RevenueCat : l'en-tête Authorization doit valoir le secret configuré dans le tableau de bord. */
webhookRoutes.post("/revenuecat", async (c) => {
  const auth = c.req.header("authorization") ?? "";
  if (!c.env.REVENUECAT_WEBHOOK_AUTH || !safeEqual(auth, c.env.REVENUECAT_WEBHOOK_AUTH)) return c.text("unauthorized", 401);
  const body = await c.req.json<{ event?: RcEvent }>().catch(() => null);
  if (!body?.event?.id || !body.event.type) return c.text("bad request", 400);
  await applyRevenueCatEvent(c.env.DB, body.event);
  return c.json({ ok: true });
});
