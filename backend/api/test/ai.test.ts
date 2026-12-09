import { describe, expect, it } from "vitest";
import { catalog, findTool } from "@fileo/catalog";
import { AI_MODELS, chunkText, srtTime, toBase64, toSrt } from "../src/ai";
import type { AppEnv } from "../src/env";
import { getJob, startJob } from "../src/jobs";
import { ApiError } from "../src/lib/errors";
import { matchesAccepted, sniff } from "../src/lib/filetype";
import { readCounter } from "../src/lib/quotas";
import { dayKey } from "../src/lib/time";
import { call, guest, PDF, testEnv } from "./helpers";

type Json = Record<string, any>;
type Call = { model: string; inputs: Record<string, any> };

const enc = new TextEncoder();
const MP3 = Uint8Array.from([0x49, 0x44, 0x33, 0x04, ...new Array(200).fill(0x20)]);
const PNG = (() => {
  const b = new Uint8Array(120);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
})();
const TEXT = enc.encode("Fileo Toolkit est une boîte à outils pour les fichiers.\n\nElle tourne sur l'appareil autant que possible.\n");

/** Faux binding Workers AI : enregistre les appels et renvoie des réponses fixes. */
function fakeAi(opts: { chat?: (c: Call) => string; whisper?: Json; markdown?: Json; fail?: Error } = {}) {
  const calls: Call[] = [];
  const ai = {
    async run(model: string, inputs: Record<string, any>) {
      calls.push({ model, inputs });
      if (opts.fail) throw opts.fail;
      if (model === AI_MODELS.speech) {
        return opts.whisper ?? {
          text: "Bonjour à tous. Merci d'être là.",
          transcription_info: { duration: 120 },
          segments: [
            { start: 0, end: 1.5, text: " Bonjour à tous." },
            { start: 1.5, end: 3.25, text: " Merci d'être là." },
          ],
        };
      }
      const text = opts.chat?.({ model, inputs }) ?? "Résumé du document.";
      return { choices: [{ message: { content: text } }], usage: { prompt_tokens: 1000, completion_tokens: 200 } };
    },
    async toMarkdown(doc: { name: string; blob: Blob }) {
      calls.push({ model: "toMarkdown", inputs: { name: doc.name, size: doc.blob.size } });
      return opts.markdown ?? { name: doc.name, format: "markdown", data: "Contenu extrait du PDF, assez long pour être résumé correctement." };
    },
  };
  const env = Object.create(testEnv) as AppEnv;
  Object.defineProperty(env, "AI", { value: ai });
  return { env, calls };
}

async function premiumUser() {
  const g = await guest();
  const now = Date.now();
  await testEnv.DB.prepare(
    `INSERT INTO entitlements (user_id, entitlement_id, product_id, store, expires_at, event_ts, updated_at)
     VALUES (?1, 'premium', 'fileo_premium_monthly', 'play_store', ?2, ?3, ?3)`,
  )
    .bind(g.id, now + 86_400_000, now)
    .run();
  return g;
}

async function giveCredit(userId: string) {
  await testEnv.DB.prepare(
    `INSERT INTO reward_credits (id, user_id, source, transaction_id, granted_at, expires_at) VALUES (?1, ?2, 'admob', ?1, ?3, ?4)`,
  )
    .bind(crypto.randomUUID(), userId, Date.now(), Date.now() + 86_400_000)
    .run();
}

async function prepare(token: string, tool: string, mime: string, bytes: Uint8Array, options: Json = {}) {
  const res = await call("/v1/jobs", { method: "POST", token, json: { tool, options, input: { mime, size: bytes.length } } });
  expect(res.status).toBe(201);
  const j = (await res.json()) as Json;
  const job = (await getJob(testEnv, j.id))!;
  await testEnv.FILES.put(job.input_key, bytes);
  return job;
}

async function output(key: string | null) {
  const o = await testEnv.FILES.get(key!);
  return o ? await o.text() : null;
}

describe("détection des fichiers audio et texte", () => {
  it("reconnaît MP3, WAV, OGG, AAC et le texte brut", () => {
    expect(sniff(MP3)).toBe("mp3");
    expect(sniff(Uint8Array.from([0xff, 0xfb, 0x90, 0x64]))).toBe("mp3");
    expect(sniff(Uint8Array.from([0xff, 0xf1, 0x50, 0x80]))).toBe("aac");
    expect(sniff(enc.encode("RIFF\0\0\0\0WAVEfmt "))).toBe("wav");
    expect(sniff(enc.encode("OggS\0\x02\0\0\0\0\0\0"))).toBe("ogg");
    expect(sniff(enc.encode("Bonjour, ceci est un texte accentué : éàü 日本語"))).toBe("text");
    expect(sniff(Uint8Array.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]))).toBe("unknown");
    const audio = findTool(catalog, "audio.transcribe")!.inputs.mime;
    expect(matchesAccepted("mp3", audio)).toBe(true);
    expect(matchesAccepted("isobmff", audio)).toBe(true);
    expect(matchesAccepted("text", findTool(catalog, "document.summarize")!.inputs.mime)).toBe(true);
    expect(matchesAccepted("text", findTool(catalog, "pdf.compress")!.inputs.mime)).toBe(false);
  });
});

describe("utilitaires IA", () => {
  it("formate les sous-titres SRT", () => {
    expect(srtTime(3723.456)).toBe("01:02:03,456");
    const srt = toSrt([{ start: 0, end: 1.5, text: " Bonjour." }, { start: 1.5, end: 3, text: "Merci." }], undefined, "", 3);
    expect(srt).toBe("1\n00:00:00,000 --> 00:00:01,500\nBonjour.\n\n2\n00:00:01,500 --> 00:00:03,000\nMerci.\n");
    const fromVtt = toSrt(undefined, "WEBVTT\n\n00:00.000 --> 00:02.000\nSalut\n", "Salut", 2);
    expect(fromVtt).toBe("1\n00:00:00,000 --> 00:00:02,000\nSalut\n");
  });

  it("découpe un long texte aux fins de paragraphe", () => {
    const para = "Une phrase assez longue pour remplir le paragraphe. ".repeat(20).trim();
    const chunks = chunkText([para, para, para].join("\n\n"), 2500);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(2500);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe([para, para, para].join(" ").replace(/\s+/g, " "));
  });

  it("encode en base64 par blocs", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
    let ref = "";
    for (const b of bytes) ref += String.fromCharCode(b);
    expect(toBase64(bytes)).toBe(btoa(ref));
  });
});

describe("outils Workers AI", () => {
  it("exige un crédit de pub ou le Premium, comme la suppression de fond", async () => {
    const { token } = await guest();
    const job = await prepare(token, "audio.transcribe", "audio/mpeg", MP3);
    const res = await call(`/v1/jobs/${job.id}/start`, { method: "POST", token });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Json).error.code).toBe("reward_required");
  });

  it("transcrit un audio en SRT avec un crédit, et compte les neurones réels", async () => {
    const { token, id } = await guest();
    await giveCredit(id);
    const { env, calls } = fakeAi();
    const job = await prepare(token, "audio.transcribe", "audio/mpeg", MP3, { to: "srt" });
    const before = await readCounter(testEnv.DB, "_global", dayKey(Date.now()), "ai_neurons");
    const done = await startJob(env, { id, kind: "guest" }, findTool(catalog, "audio.transcribe")!, job);
    expect(done.status).toBe("done");
    expect(done.output_key).toBe(`out/${job.id}/result.srt`);
    expect(done.output_mime).toBe("text/plain; charset=utf-8");
    expect(await output(done.output_key)).toBe("1\n00:00:00,000 --> 00:00:01,500\nBonjour à tous.\n\n2\n00:00:01,500 --> 00:00:03,250\nMerci d'être là.\n");
    expect(calls[0]!.model).toBe("@cf/openai/whisper-large-v3-turbo");
    // 2 minutes d'audio à 46,63 neurones la minute.
    expect((await readCounter(testEnv.DB, "_global", dayKey(Date.now()), "ai_neurons")) - before).toBe(94);
    // L'entrée est supprimée, le crédit consommé.
    expect(await testEnv.FILES.head(job.input_key)).toBeNull();
    const credit = await testEnv.DB.prepare(`SELECT job_id FROM reward_credits WHERE user_id = ?1`).bind(id).first<{ job_id: string }>();
    expect(credit?.job_id).toBe(job.id);
  });

  it("transcrit en texte brut, une ligne par segment", async () => {
    const { token, id } = await guest();
    await giveCredit(id);
    const { env } = fakeAi();
    const job = await prepare(token, "audio.transcribe", "audio/mpeg", MP3);
    const done = await startJob(env, { id, kind: "guest" }, findTool(catalog, "audio.transcribe")!, job);
    expect(done.output_key).toBe(`out/${job.id}/result.txt`);
    expect(await output(done.output_key)).toBe("Bonjour à tous.\nMerci d'être là.\n");
  });

  it("résume un PDF dans la langue demandée (Premium)", async () => {
    const { token, id } = await premiumUser();
    const { env, calls } = fakeAi({ chat: () => "- Point clé un\n- Point clé deux" });
    const job = await prepare(token, "document.summarize", "application/pdf", PDF, { length: "detailed", lang: "de" });
    const done = await startJob(env, { id, kind: "guest" }, findTool(catalog, "document.summarize")!, job);
    expect(done.status).toBe("done");
    expect(await output(done.output_key)).toBe("- Point clé un\n- Point clé deux\n");
    expect(calls.map((c) => c.model)).toEqual(["toMarkdown", "@cf/google/gemma-4-26b-a4b-it"]);
    const sys = calls[1]!.inputs.messages[0].content as string;
    expect(sys).toContain("in German");
    expect(sys).toContain("detailed summary");
    expect(calls[1]!.inputs.messages[1].content).toContain("Contenu extrait du PDF");
    const ai = await testEnv.DB.prepare(`SELECT count FROM usage_counters WHERE owner = ?1 AND kind = 'ai'`).bind(id).first<{ count: number }>();
    expect(ai?.count).toBe(1);
  });

  it("traduit un fichier texte vers la langue cible", async () => {
    const { token, id } = await premiumUser();
    const { env, calls } = fakeAi({ chat: (c) => `[ES] ${c.inputs.messages[1].content}` });
    const job = await prepare(token, "document.translate", "text/plain", TEXT, { target: "es" });
    const done = await startJob(env, { id, kind: "guest" }, findTool(catalog, "document.translate")!, job);
    expect(done.status).toBe("done");
    expect(calls.every((c) => c.model === AI_MODELS.text)).toBe(true);
    expect(calls[0]!.inputs.messages[0].content).toContain("into Spanish");
    expect(await output(done.output_key)).toContain("[ES] Fileo Toolkit est une boîte à outils");
  });

  it("extrait le texte d'une image, ou signale l'absence de texte en rendant le crédit", async () => {
    const { token, id } = await guest();
    await giveCredit(id);
    const { env, calls } = fakeAi({ chat: () => "TICKET N° 42\nTotal : 12,50 €" });
    const job = await prepare(token, "image.ocr", "image/png", PNG);
    const done = await startJob(env, { id, kind: "guest" }, findTool(catalog, "image.ocr")!, job);
    expect(await output(done.output_key)).toBe("TICKET N° 42\nTotal : 12,50 €\n");
    const content = calls[0]!.inputs.messages[0].content as Json[];
    expect(content[1]!.image_url.url).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);

    await giveCredit(id);
    const empty = fakeAi({ chat: () => "NO_TEXT" });
    const job2 = await prepare(token, "image.ocr", "image/png", PNG);
    const failed = await startJob(empty.env, { id, kind: "guest" }, findTool(catalog, "image.ocr")!, job2);
    expect(failed.status).toBe("failed");
    expect(failed.error_code).toBe("no_text");
    // Crédit rendu : il reste utilisable.
    const left = await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM reward_credits WHERE user_id = ?1 AND consumed_at IS NULL`).bind(id).first<{ n: number }>();
    expect(left?.n).toBe(1);
  });

  it("rend le crédit quand Workers AI tombe en panne", async () => {
    const { token, id } = await guest();
    await giveCredit(id);
    const { env } = fakeAi({ fail: new Error("InferenceUpstreamError: 3040 capacity") });
    const job = await prepare(token, "document.summarize", "text/plain", TEXT);
    const failed = await startJob(env, { id, kind: "guest" }, findTool(catalog, "document.summarize")!, job);
    expect(failed.error_code).toBe("engine_error");
    const left = await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM reward_credits WHERE user_id = ?1 AND consumed_at IS NULL`).bind(id).first<{ n: number }>();
    expect(left?.n).toBe(1);
  });

  it("coupe la fonction quand le budget de neurones du jour est épuisé, sans consommer de crédit", async () => {
    const { token, id } = await guest();
    await giveCredit(id);
    const day = dayKey(Date.now());
    await testEnv.DB.prepare(
      `INSERT INTO usage_counters (owner, period, kind, count) VALUES ('_global', ?1, 'ai_neurons', 8990)
       ON CONFLICT (owner, period, kind) DO UPDATE SET count = 8990`,
    )
      .bind(day)
      .run();
    const { env, calls } = fakeAi();
    const job = await prepare(token, "document.translate", "text/plain", TEXT, { target: "fr" });
    const err = await startJob(env, { id, kind: "guest" }, findTool(catalog, "document.translate")!, job).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe("ai_budget_day");
    expect(calls).toHaveLength(0);
    const left = await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM reward_credits WHERE user_id = ?1 AND consumed_at IS NULL`).bind(id).first<{ n: number }>();
    expect(left?.n).toBe(1);
    await testEnv.DB.prepare(`DELETE FROM usage_counters WHERE owner = '_global' AND kind = 'ai_neurons'`).run();
  });

  it("refuse un fichier audio trop gros pour Workers AI", async () => {
    const { token } = await guest();
    const res = await call("/v1/jobs", { method: "POST", token, json: { tool: "audio.transcribe", input: { mime: "audio/mpeg", size: 26 * 1024 * 1024 } } });
    expect(res.status).toBe(413);
  });
});
