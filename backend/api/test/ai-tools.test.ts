import { afterEach, describe, expect, it } from "vitest";
import { cuesToSrt, invoiceCsv, normalizeInvoice, parseJsonObject, parseNumbered, parseSrt, splitSegments } from "../src/lib/ai";
import { call, guest, testEnv } from "./helpers";

type Json = Record<string, any>;
const ai = testEnv.AI as unknown as { run: (model: string, input: Json) => Promise<unknown> };
const original = ai.run;
let calls: { model: string; input: Json }[] = [];
const mockAi = (fn: (model: string, input: Json) => unknown) => {
  calls = [];
  ai.run = async (model, input) => {
    calls.push({ model, input });
    return fn(model, input);
  };
};
afterEach(() => {
  ai.run = original;
});
const chat = (content: string) => ({ choices: [{ message: { role: "assistant", content } }] });
const isSpeech = (m: string) => m.includes("whisper");
const MP3 = btoa("ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000" + "\u0000".repeat(40));

async function withCredit() {
  const g = await guest();
  const now = Date.now();
  await testEnv.DB.prepare(`INSERT INTO reward_credits (id, user_id, source, transaction_id, granted_at, expires_at) VALUES (?1, ?2, 'admob', ?3, ?4, ?5)`)
    .bind(crypto.randomUUID(), g.id, crypto.randomUUID(), now, now + 3600_000)
    .run();
  return g.token;
}
const run = (token: string, json: Json) => call("/v1/ai/run", { method: "POST", token, json });
const credits = async (token: string) => ((await (await call("/v1/me", { token })).json()) as Json).quotas.rewardCredits;

const SRT = "1\n00:00:00,000 --> 00:00:02,000\nHello\n\n2\n00:00:02,000 --> 00:00:04,000\nHow are you?\nFine\n";

describe("nouveaux outils IA", () => {
  it("répond à une question sur un document, et refuse une question vide sans débiter", async () => {
    mockAi(() => chat("42 €"));
    const token = await withCredit();
    const empty = await run(token, { tool: "ai.ask", options: { question: "  ", lang: "fr" }, text: "Total : 42 €" });
    expect(((await empty.json()) as Json).error.code).toBe("no_question");
    expect(calls).toHaveLength(0);
    const res = await run(token, { tool: "ai.ask", options: { question: "Quel est le total ?", lang: "fr" }, text: "Total : 42 €" });
    expect(await res.json()).toEqual({ text: "42 €" });
    expect(calls[0]!.input.messages[1].content).toContain("Quel est le total ?");
  });

  it("corrige sans traduire", async () => {
    mockAi(() => chat("Bonjour à tous."));
    const res = await run(await withCredit(), { tool: "ai.rewrite", options: { rewrite: "correct" }, text: "bonjour a tous" });
    expect(((await res.json()) as Json).text).toBe("Bonjour à tous.");
    expect(calls[0]!.input.messages[0].content).toContain("never translate");
  });

  it("extrait une facture, avec un second essai si le JSON est cassé", async () => {
    const answers = ["désolé", '```json\n{"supplier_name":"ACME, SARL","total":"1 234.50 €","currency":"EUR","intrus":1,"items":[{"description":"=cmd","quantity":2,"amount":10}]}\n```'];
    mockAi(() => chat(answers.shift()!));
    const body = (await (await run(await withCredit(), { tool: "ai.extract-data", text: "Facture" })).json()) as Json;
    expect(calls).toHaveLength(2);
    expect(body.data).toMatchObject({ supplier_name: "ACME, SARL", total: 1234.5, currency: "EUR", due_date: null });
    expect(body.data).not.toHaveProperty("intrus");
    const [head, line] = body.csv.split("\r\n");
    expect(head).toContain("supplier_name");
    expect(line).toContain('"ACME, SARL"');
    expect(line).toContain("'=cmd");
  });

  it("traduit un SRT en gardant les horaires, et redemande une réplique oubliée", async () => {
    const answers = ["[1] Hallo", "[2] Wie geht's? Gut"];
    mockAi(() => chat(answers.shift()!));
    const body = (await (await run(await withCredit(), { tool: "ai.translate", options: { target: "de" }, text: SRT })).json()) as Json;
    expect(body.text).toBe("1\n00:00:00,000 --> 00:00:02,000\nHallo\n\n2\n00:00:02,000 --> 00:00:04,000\nWie geht's? Gut\n");
  });

  it("crée des sous-titres, traduits ou non", async () => {
    mockAi((m) => (isSpeech(m) ? { text: "Hello there", segments: [{ start: 0, end: 1.5, text: "Hello there" }], transcription_info: { language: "en", duration: 1.5 } } : chat("[1] Bonjour")));
    const same = (await (await run(await withCredit(), { tool: "ai.subtitles", options: { target: "none", output: "srt" }, audio: MP3 })).json()) as Json;
    expect(same.srt).toContain("Hello there");
    expect(calls).toHaveLength(1);
    const fr = (await (await run(await withCredit(), { tool: "ai.subtitles", options: { target: "fr" }, audio: MP3 })).json()) as Json;
    expect(fr.srt).toBe("1\n00:00:00,000 --> 00:00:01,500\nBonjour\n");
  });

  it("résume un son et rend le crédit s'il ne contient aucune parole", async () => {
    mockAi((m) => (isSpeech(m) ? { text: "Réunion lundi", segments: [] } : chat("Réunion prévue.")));
    const ok = (await (await run(await withCredit(), { tool: "ai.summarize-audio", options: { lang: "fr" }, audio: MP3 })).json()) as Json;
    expect(ok).toEqual({ text: "Réunion prévue.", transcript: "Réunion lundi" });
    mockAi(() => ({ text: "", segments: [] }));
    const token = await withCredit();
    const res = await run(token, { tool: "ai.summarize-audio", options: { lang: "fr" }, audio: MP3 });
    expect(res.status).toBe(422);
    expect(((await res.json()) as Json).error.code).toBe("no_speech");
    expect(await credits(token)).toBe(1);
  });
});

describe("fonctions de texte", () => {
  it("lit et réécrit un SRT", () => {
    const cues = parseSrt("\ufeff" + SRT.replace(/\n/g, "\r\n"))!;
    expect(cues).toHaveLength(2);
    expect(cuesToSrt(cues)).toBe(SRT);
    expect(parseSrt("Un texte ordinaire.\n\nAvec deux paragraphes.")).toBeNull();
  });

  it("lit une réponse numérotée", () => {
    expect([...parseNumbered("[1] a\nsuite\n[3] c")]).toEqual([[1, "a\nsuite"], [3, "c"]]);
  });

  it("coupe les longues répliques en gardant la durée totale", () => {
    const out = splitSegments([{ start: 10, end: 20, text: "mot ".repeat(60) }]);
    expect(out.length).toBeGreaterThan(2);
    expect(out[0]!.start).toBe(10);
    expect(out.at(-1)!.end).toBeCloseTo(20);
    expect(out.every((s) => s.text!.length <= 84)).toBe(true);
    expect(splitSegments([{ start: 0, end: 9, text: "字".repeat(100) }])).toHaveLength(3);
  });

  it("tolère un JSON entouré de texte et une facture sans ligne", () => {
    expect(parseJsonObject("Voici : {\"a\":1} fin")).toEqual({ a: 1 });
    expect(parseJsonObject("rien")).toBeNull();
    expect(invoiceCsv(normalizeInvoice({ total: 5 })).split("\r\n")).toHaveLength(2);
  });
});
