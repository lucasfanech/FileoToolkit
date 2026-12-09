import { afterEach, describe, expect, it } from "vitest";
import { chunkText, toSrt } from "../src/lib/ai";
import { call, guest, testEnv } from "./helpers";

type Json = Record<string, any>;
type Run = (model: string, input: Json) => Promise<unknown>;

const ai = testEnv.AI as unknown as { run: Run };
const original = ai.run;
const calls: { model: string; input: Json }[] = [];
function mockAi(fn: Run) {
  calls.length = 0;
  ai.run = async (model, input) => {
    calls.push({ model, input });
    try {
      return await fn(model, input);
    } catch (e) {
      // Erreur recréée ici : vitest la signalerait sinon comme non gérée.
      throw new Error((e as Error).message);
    }
  };
}
afterEach(() => {
  ai.run = original;
});

const chat = (content: string) => ({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });

async function giveCredit(userId: string) {
  const now = Date.now();
  await testEnv.DB.prepare(
    `INSERT INTO reward_credits (id, user_id, source, transaction_id, granted_at, expires_at) VALUES (?1, ?2, 'admob', ?3, ?4, ?5)`,
  )
    .bind(crypto.randomUUID(), userId, crypto.randomUUID(), now, now + 3600_000)
    .run();
}
const credits = async (token: string) => ((await (await call("/v1/me", { token })).json()) as Json).quotas.rewardCredits;
const run = (token: string, json: Json) => call("/v1/ai/run", { method: "POST", token, json });
// MP3 minimal : en-tête ID3 suivi de zéros, en base64.
const MP3 = btoa("ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000" + "\u0000".repeat(40));

describe("outils IA (Workers AI)", () => {
  it("exige un crédit de pub ou le Premium, sans appeler le modèle", async () => {
    mockAi(async () => chat("résumé"));
    const { token } = await guest();
    const res = await run(token, { tool: "ai.summarize", options: { lang: "fr" }, text: "Bonjour" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Json).error.code).toBe("reward_required");
    expect(calls).toHaveLength(0);
  });

  it("résume avec un crédit, dans la langue demandée, et consomme le crédit", async () => {
    mockAi(async () => chat("- Point clé"));
    const { token, id } = await guest();
    await giveCredit(id);
    const res = await run(token, { tool: "ai.summarize", options: { lang: "ja", length: "detailed" }, text: "Un long document." });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Json).text).toBe("- Point clé");
    expect(calls[0]!.model).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(calls[0]!.input.messages[0].content).toContain("Japanese");
    expect(calls[0]!.input.messages[1].content).toContain("<document>");
    expect(await credits(token)).toBe(0);
  });

  it("traduit par morceaux et recolle dans l'ordre", async () => {
    mockAi(async (_m, input) => chat(`[${String(input.messages[1].content).length}]`));
    const { token, id } = await guest();
    await giveCredit(id);
    const para = "Une phrase assez longue pour remplir le morceau. ".repeat(40);
    const text = Array.from({ length: 6 }, () => para).join("\n\n");
    const res = await run(token, { tool: "ai.translate", options: { target: "de" }, text });
    expect(res.status).toBe(200);
    const out = ((await res.json()) as Json).text as string;
    expect(calls.length).toBeGreaterThan(1);
    expect(out.split("\n\n")).toHaveLength(calls.length);
    expect(calls[0]!.input.messages[0].content).toContain("German");
  });

  it("rend le crédit si le modèle échoue, et signale l'allocation épuisée", async () => {
    const { token, id } = await guest();
    await giveCredit(id);
    mockAi(async () => {
      throw new Error("AiError: 3036: boom");
    });
    let res = await run(token, { tool: "ai.translate", options: { target: "en" }, text: "Bonjour" });
    expect(res.status).toBe(502);
    expect(((await res.json()) as Json).error.code).toBe("engine_error");
    expect(await credits(token)).toBe(1);

    mockAi(async () => {
      throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
    });
    res = await run(token, { tool: "ai.translate", options: { target: "en" }, text: "Bonjour" });
    expect(res.status).toBe(503);
    expect(((await res.json()) as Json).error.code).toBe("ai_budget_day");
    expect(await credits(token)).toBe(1);
  });

  it("refuse un texte vide ou trop long sans débiter", async () => {
    mockAi(async () => chat("x"));
    const { token, id } = await guest();
    await giveCredit(id);
    expect(((await (await run(token, { tool: "ai.summarize", text: "   " })).json()) as Json).error.code).toBe("no_text");
    const long = await run(token, { tool: "ai.translate", text: "a".repeat(30_001) });
    expect(long.status).toBe(413);
    expect(((await long.json()) as Json).error.code).toBe("text_too_long");
    expect((await run(token, { tool: "ai.translate", options: { target: "xx" }, text: "a" })).status).toBe(400);
    expect((await run(token, { tool: "pdf.compress", text: "a" })).status).toBe(400);
    expect(await credits(token)).toBe(1);
    expect(calls).toHaveLength(0);
  });

  it("transcrit un MP3 en texte et en sous-titres SRT", async () => {
    mockAi(async () => ({
      text: "Bonjour à tous. Merci.",
      transcription_info: { language: "fr", duration: 4.2 },
      segments: [
        { start: 0, end: 2.1, text: " Bonjour à tous." },
        { start: 2.1, end: 4.2, text: " Merci." },
      ],
    }));
    const { token, id } = await guest();
    await giveCredit(id);
    const bad = await run(token, { tool: "ai.transcribe", audio: btoa("RIFF....WAVEfmt " + "\u0000".repeat(40)) });
    expect(bad.status).toBe(415);
    const res = await run(token, { tool: "ai.transcribe", audio: MP3 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Json;
    expect(body.text).toBe("Bonjour à tous.\nMerci.");
    expect(body.srt).toContain("1\n00:00:00,000 --> 00:00:02,100\nBonjour à tous.");
    expect(body.language).toBe("fr");
    expect(calls[0]!.model).toBe("@cf/openai/whisper-large-v3-turbo");
  });

  it("n'accepte pas les outils IA par /v1/jobs", async () => {
    const { token } = await guest();
    const res = await call("/v1/jobs", { method: "POST", token, json: { tool: "ai.summarize", input: { mime: "application/pdf", size: 10 } } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).error.code).toBe("use_ai_endpoint");
  });
});

describe("découpage et SRT", () => {
  it("découpe aux paragraphes sans rien perdre", () => {
    const text = ["a".repeat(2000), "b".repeat(2000), "c".repeat(9000)].join("\n\n");
    const parts = chunkText(text, 3500);
    expect(parts.every((p) => p.length <= 3500)).toBe(true);
    expect(parts.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
  });

  it("formate les horodatages SRT", () => {
    expect(toSrt([{ start: 3661.5, end: 3662, text: "x" }])).toBe("1\n01:01:01,500 --> 01:01:02,000\nx\n");
  });
});
