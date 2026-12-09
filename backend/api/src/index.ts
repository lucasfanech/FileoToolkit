import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { list, type AppEnv, type HonoEnv } from "./env";
import { ApiError } from "./lib/errors";
import { getCatalog } from "./catalog";
import { dailyCleanup, purgeExpiredFiles } from "./cron/purge";
import { aiRoutes } from "./routes/ai";
import { authRoutes } from "./routes/auth";
import { internalRoutes } from "./routes/internal";
import { jobRoutes } from "./routes/jobs";
import { meRoutes } from "./routes/me";
import { rewardRoutes } from "./routes/rewards";
import { webhookRoutes } from "./routes/webhooks";

export { JobProgress } from "./do/job-progress";

const app = new Hono<HonoEnv>();

app.use("*", secureHeaders());
app.use(
  "/v1/*",
  cors({
    origin: (origin, c) => (list((c.env as AppEnv).ALLOWED_ORIGINS).includes(origin) ? origin : null),
    allowHeaders: ["authorization", "content-type"],
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    maxAge: 86400,
  }),
);

app.get("/health", (c) => c.json({ ok: true, env: c.env.ENVIRONMENT }));

/** Catalogue partagé par le site et l'app (formats, options, où tourne chaque outil, offre requise). */
app.get("/v1/catalog", async (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(await getCatalog(c.env));
});

app.route("/v1/auth", authRoutes);
app.route("/v1/me", meRoutes);
app.route("/v1/jobs", jobRoutes);
app.route("/v1/ai", aiRoutes);
app.route("/v1/rewards", rewardRoutes);
app.route("/v1/webhooks", webhookRoutes);
app.route("/internal", internalRoutes);

app.notFound((c) => c.json({ error: { code: "not_found", message: "Route inconnue" } }, 404));
app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }, err.status);
  }
  // Journal technique sans donnée personnelle : ni nom de fichier, ni contenu, ni IP complète.
  console.error("unhandled", c.req.method, new URL(c.req.url).pathname, err instanceof Error ? err.message : String(err));
  return c.json({ error: { code: "internal", message: "Erreur interne" } }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    if (controller.cron === "30 2 * * *") ctx.waitUntil(dailyCleanup(env as AppEnv));
    else ctx.waitUntil(purgeExpiredFiles(env as AppEnv).then((r) => console.log("purge", JSON.stringify(r))));
  },
} satisfies ExportedHandler<AppEnv>;

export { app };
