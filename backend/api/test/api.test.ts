import { describe, expect, it } from "vitest";
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import worker from "../src/index";
import { call, guest, PDF, RUNNER, testEnv } from "./helpers";
import { hmacSha256 } from "../src/lib/ids";

type Json = Record<string, any>;

describe("API", () => {
  it("répond sur /health et sert le catalogue", async () => {
    expect((await call("/health")).status).toBe(200);
    const cat = (await (await call("/v1/catalog")).json()) as Json;
    expect(cat.tools.some((t: Json) => t.id === "pdf.from-office")).toBe(true);
  });

  it("refuse l'accès sans session", async () => {
    expect((await call("/v1/me")).status).toBe(401);
  });

  it("crée un invité et expose son offre et ses quotas", async () => {
    const { token } = await guest();
    const me = (await (await call("/v1/me", { token })).json()) as Json;
    expect(me.plan).toBe("guest");
    expect(me.ads).toBe(true);
    expect(me.quotas.serverJobs).toEqual({ used: 0, limit: 1, period: "day" });
  });

  it("refuse un outil local, un type non pris en charge et un fichier trop gros", async () => {
    const { token } = await guest();
    const base = { method: "POST", token };
    expect((await call("/v1/jobs", { ...base, json: { tool: "nope", input: { mime: "application/pdf", size: 10 } } })).status).toBe(404);
    expect((await call("/v1/jobs", { ...base, json: { tool: "pdf.compress", input: { mime: "image/png", size: 10 } } })).status).toBe(400);
    expect((await call("/v1/jobs", { ...base, json: { tool: "pdf.compress", input: { mime: "application/pdf", size: 101 * 1048576 } } })).status).toBe(413);
    expect((await call("/v1/jobs", { ...base, json: { tool: "pdf.compress", options: { level: "max" }, input: { mime: "application/pdf", size: 10 } } })).status).toBe(400);
  });

  it("déroule une tâche VPS de bout en bout et efface l'entrée à la fin", async () => {
    const { token } = await guest();
    const created = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "pdf.compress", input: { mime: "application/pdf", size: PDF.length } } })).json()) as Json;
    expect(created.status).toBe("awaiting_upload");
    expect(created.upload.url).toContain("X-Amz-Signature=");
    expect(created.upload.url).toContain(".eu.r2.cloudflarestorage.com/fileo-files/in/");

    // Sans fichier, impossible de démarrer.
    expect((await call(`/v1/jobs/${created.id}/start`, { method: "POST", token })).status).toBe(409);

    // Le client envoie le fichier (simulé : écriture directe dans R2).
    await testEnv.FILES.put(`in/${created.id}/input.pdf`, PDF);
    const started = await call(`/v1/jobs/${created.id}/start`, { method: "POST", token });
    expect(started.status).toBe(202);
    const sv = (await started.json()) as Json;
    expect(sv.status).toBe("queued");
    expect(sv.watchUrl).toMatch(/^wss:\/\/.*\/watch\?exp=\d+&sig=/);

    // Le VPS prend la tâche…
    expect((await call(`/internal/jobs/${created.id}/claim`, { method: "POST" })).status).toBe(401);
    const claim = (await (await call(`/internal/jobs/${created.id}/claim`, { method: "POST", headers: RUNNER })).json()) as Json;
    expect(claim.engine).toBe("ghostscript");
    expect(claim.options).toEqual({ level: "recommended" });
    expect(claim.output.key).toBe(`out/${created.id}/result.pdf`);
    // … une seule fois.
    expect((await call(`/internal/jobs/${created.id}/claim`, { method: "POST", headers: RUNNER })).status).toBe(409);

    expect((await call(`/internal/jobs/${created.id}/progress`, { method: "POST", headers: RUNNER, json: { progress: 40 } })).status).toBe(200);

    // … dépose le résultat et le signale.
    await testEnv.FILES.put(claim.output.key, PDF);
    const done = await call(`/internal/jobs/${created.id}/complete`, { method: "POST", headers: RUNNER, json: { outputKey: claim.output.key, outputMime: "application/pdf" } });
    expect(done.status).toBe(200);
    expect(await testEnv.FILES.head(`in/${created.id}/input.pdf`)).toBeNull();

    const view = (await (await call(`/v1/jobs/${created.id}`, { token })).json()) as Json;
    expect(view.status).toBe("done");
    expect(view.download.url).toContain("response-content-disposition=");
    expect(view.download.size).toBe(PDF.length);

    // Un autre utilisateur ne voit pas la tâche.
    const other = await guest();
    expect((await call(`/v1/jobs/${created.id}`, { token: other.token })).status).toBe(404);
  });

  it("applique le quota invité (1 par jour) et rend le quota si le service échoue", async () => {
    const { token } = await guest();
    const mk = async () => {
      const j = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "pdf.compress", input: { mime: "application/pdf", size: PDF.length } } })).json()) as Json;
      await testEnv.FILES.put(`in/${j.id}/input.pdf`, PDF);
      return j.id as string;
    };
    const a = await mk();
    expect((await call(`/v1/jobs/${a}/start`, { method: "POST", token })).status).toBe(202);
    const b = await mk();
    const refused = await call(`/v1/jobs/${b}/start`, { method: "POST", token });
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as Json).error.code).toBe("server_daily_limit");

    // Échec côté serveur : quota rendu, l'utilisateur peut relancer.
    await call(`/internal/jobs/${a}/claim`, { method: "POST", headers: RUNNER });
    await call(`/internal/jobs/${a}/fail`, { method: "POST", headers: RUNNER, json: { errorCode: "timeout", refundable: true } });
    expect((await call(`/v1/jobs/${b}/start`, { method: "POST", token })).status).toBe(202);
  });

  it("rejette un fichier dont le contenu ne correspond pas au format annoncé", async () => {
    const { token } = await guest();
    const j = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "pdf.compress", input: { mime: "application/pdf", size: 100 } } })).json()) as Json;
    await testEnv.FILES.put(`in/${j.id}/input.pdf`, new TextEncoder().encode("MZ this is not a pdf at all, it is an executable".padEnd(100)));
    const res = await call(`/v1/jobs/${j.id}/start`, { method: "POST", token });
    expect(res.status).toBe(415);
    expect(await testEnv.FILES.head(`in/${j.id}/input.pdf`)).toBeNull();
  });

  it("exige un crédit de pub ou le Premium pour la suppression de fond", async () => {
    const { token } = await guest();
    const j = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "image.remove-background", input: { mime: "image/png", size: 100 } } })).json()) as Json;
    const png = new Uint8Array(100);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await testEnv.FILES.put(`in/${j.id}/input.png`, png);
    const res = await call(`/v1/jobs/${j.id}/start`, { method: "POST", token });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Json).error.code).toBe("reward_required");

    // Vidéo récompensée sur le web : ticket signé, durée minimale, usage unique, plafond du jour.
    const start = (await (await call("/v1/rewards/web/start", { method: "POST", token })).json()) as Json;
    expect(start.left).toBe(20);
    const tooSoon = await call("/v1/rewards/web/claim", { method: "POST", token, json: { ticket: start.ticket } });
    expect(((await tooSoon.json()) as Json).error.code).toBe("reward_too_soon");
    const me0 = (await (await call("/v1/me", { token })).json()) as Json;
    const nonce = "testnonce" + Math.random().toString(36).slice(2);
    const startedAt = Date.now() - 30_000;
    const sig = await hmacSha256(testEnv.SESSION_SECRET, `webreward.${me0.id}.${nonce}.${startedAt}`);
    const ticket = `${nonce}.${startedAt}.${sig}`;
    expect((await call("/v1/rewards/web/claim", { method: "POST", token, json: { ticket: `${nonce}.${startedAt}.bad` } })).status).toBe(400);
    const ok = await call("/v1/rewards/web/claim", { method: "POST", token, json: { ticket } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Json).left).toBe(19);
    expect(((await (await call("/v1/me", { token })).json()) as Json).quotas.rewardCredits).toBe(1);
    expect((await call("/v1/rewards/web/claim", { method: "POST", token, json: { ticket } })).status).toBe(400);
    await testEnv.DB.prepare(`UPDATE usage_counters SET count = 20 WHERE owner = ?1 AND kind = 'web_rewards'`).bind(me0.id).run();
    const capped = await call("/v1/rewards/web/start", { method: "POST", token });
    expect(capped.status).toBe(429);
    expect(((await capped.json()) as Json).error.code).toBe("reward_limit");
  });

  it("met à jour l'offre via le webhook RevenueCat", async () => {
    const { token, id } = await guest();
    const hook = (event: Json) => call("/v1/webhooks/revenuecat", { method: "POST", headers: { authorization: "Bearer test-rc" }, json: { api_version: "1.0", event } });
    expect((await call("/v1/webhooks/revenuecat", { method: "POST", json: { event: { id: "x", type: "TEST" } } })).status).toBe(401);

    const exp = Date.now() + 30 * 86400_000;
    expect((await hook({ id: "e1", type: "INITIAL_PURCHASE", app_user_id: id, entitlement_ids: ["premium"], product_id: "fileo_premium_monthly", expiration_at_ms: exp, event_timestamp_ms: Date.now() - 1000 })).status).toBe(200);
    let me = (await (await call("/v1/me", { token })).json()) as Json;
    expect(me.plan).toBe("premium");
    expect(me.ads).toBe(false);

    // Rejeu ignoré, puis expiration.
    await hook({ id: "e1", type: "INITIAL_PURCHASE", app_user_id: id, entitlement_ids: ["premium"], expiration_at_ms: exp });
    await hook({ id: "e2", type: "EXPIRATION", app_user_id: id, entitlement_ids: ["premium"], expiration_at_ms: Date.now() - 1, event_timestamp_ms: Date.now() });
    me = (await (await call("/v1/me", { token })).json()) as Json;
    expect(me.plan).toBe("guest");

    await hook({ id: "e3", type: "NON_RENEWING_PURCHASE", app_user_id: id, entitlement_ids: ["premium"], product_id: "fileo_premium_lifetime", expiration_at_ms: null, event_timestamp_ms: Date.now() + 1 });
    me = (await (await call("/v1/me", { token })).json()) as Json;
    expect(me.plan).toBe("lifetime");
    expect(me.quotas.ai.period).toBe("month");
  });

  it("purge les fichiers expirés et les orphelins par le Cron", async () => {
    const { token } = await guest();
    const j = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "pdf.compress", input: { mime: "application/pdf", size: PDF.length } } })).json()) as Json;
    await testEnv.FILES.put(`in/${j.id}/input.pdf`, PDF);
    await testEnv.DB.prepare(`UPDATE jobs SET expires_at = ?2 WHERE id = ?1`).bind(j.id, Date.now() - 1).run();

    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: "*/15 * * * *" }), testEnv, ctx);
    await waitOnExecutionContext(ctx);

    expect(await testEnv.FILES.head(`in/${j.id}/input.pdf`)).toBeNull();
    const row = await testEnv.DB.prepare(`SELECT status, purged_at FROM jobs WHERE id = ?1`).bind(j.id).first<Json>();
    expect(row?.status).toBe("expired");
    expect(row?.purged_at).toBeTypeOf("number");
  });

  it("supprime le compte et ses fichiers", async () => {
    const { token, id } = await guest();
    const j = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "pdf.compress", input: { mime: "application/pdf", size: PDF.length } } })).json()) as Json;
    await testEnv.FILES.put(`in/${j.id}/input.pdf`, PDF);
    expect((await call("/v1/me", { method: "DELETE", token })).status).toBe(204);
    expect(await testEnv.FILES.head(`in/${j.id}/input.pdf`)).toBeNull();
    expect(await testEnv.DB.prepare(`SELECT id FROM users WHERE id = ?1`).bind(id).first()).toBeNull();
  });
});
