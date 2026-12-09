import { Hono } from "hono";
import { findTool, runsOnWorkersAi, validateOptions } from "@fileo/catalog";
import type { HonoEnv } from "../env";
import { rateLimit, requireUser } from "../auth";
import { getCatalog } from "../catalog";
import { ApiError, badRequest, notFound, tooLarge, unavailable } from "../lib/errors";
import { randomId } from "../lib/ids";
import { refund, reserve, reserveAiBudget, resolvePlan, type Charge } from "../lib/quotas";
import {
  AUDIO_MAX_BYTES,
  AiFailure,
  SUMMARY_MAX_CHARS,
  TRANSLATE_MAX_CHARS,
  looksLikeMp3,
  summarize,
  transcribe,
  translate,
} from "../lib/ai";

export const aiRoutes = new Hono<HonoEnv>();
aiRoutes.use("*", requireUser, rateLimit("RL_API"));

/** Taille maximale du corps JSON : le son en base64 (4/3 de AUDIO_MAX_BYTES) plus une marge. */
const MAX_BODY = Math.ceil((AUDIO_MAX_BYTES * 4) / 3) + 64 * 1024;

/**
 * Outils IA sans fichier stocké : le client envoie le texte extrait du document, ou le son
 * réencodé en MP3 mono (base64), et reçoit le résultat dans la réponse.
 *
 *   POST /v1/ai/run { tool: "ai.summarize", options: { length, lang }, text }  -> { text }
 *   POST /v1/ai/run { tool: "ai.translate", options: { target }, text }       -> { text }
 *   POST /v1/ai/run { tool: "ai.transcribe", audio }                          -> { text, srt, language?, duration? }
 *
 * Même règle d'accès que les autres fonctions IA : Premium (plafond journalier ou mensuel),
 * sinon un crédit de pub récompensée (`reward_required`). Le quota est rendu si le modèle échoue.
 */
aiRoutes.post("/run", async (c) => {
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_BODY) throw tooLarge("Contenu trop volumineux pour cette fonction.");
  const body = await c.req
    .json<{ tool?: string; options?: Record<string, unknown>; text?: unknown; audio?: unknown }>()
    .catch(() => null);
  if (!body?.tool) throw badRequest("invalid_body", "Attendu : { tool, options?, text | audio }");

  const tool = findTool(await getCatalog(c.env), body.tool);
  if (!tool || !tool.enabled) throw notFound("Outil inconnu ou désactivé");
  if (!runsOnWorkersAi(tool)) throw badRequest("not_ai_tool", "Cet outil ne passe pas par /v1/ai/run.");
  const opts = validateOptions(tool, body.options);
  if (!opts.ok) throw badRequest("invalid_options", "Options invalides", opts.errors);

  // Contrôles du contenu avant de débiter quoi que ce soit.
  let text = "";
  let audio = "";
  if (tool.id === "ai.transcribe") {
    if (typeof body.audio !== "string" || body.audio.length < 16) throw badRequest("invalid_body", "Attendu : { audio } (MP3 en base64)");
    audio = body.audio;
    if ((audio.length * 3) / 4 > AUDIO_MAX_BYTES) throw tooLarge("Son trop long : 10 minutes maximum.");
    if (!looksLikeMp3(audio)) throw new ApiError(415, "file_type_mismatch", "Le son doit être un MP3.");
  } else {
    if (typeof body.text !== "string") throw badRequest("invalid_body", "Attendu : { text }");
    text = body.text.replace(/\u0000/g, "").trim();
    if (!text) throw new ApiError(422, "no_text", "Aucun texte à traiter dans ce document.");
    const max = tool.id === "ai.translate" ? TRANSLATE_MAX_CHARS : SUMMARY_MAX_CHARS;
    if (text.length > max) throw new ApiError(413, "text_too_long", `Texte trop long : ${max} caractères maximum.`, { max });
  }

  const user = c.get("user");
  const now = Date.now();
  const plan = await resolvePlan(c.env, user, now);
  const runId = `ai_${randomId()}`;
  const charge = await reserve(c.env, user, plan, tool, runId, now);
  const charges: Charge[] = [charge];
  try {
    charges.push(await reserveAiBudget(c.env, now));
  } catch (e) {
    await refund(c.env, charge);
    throw e;
  }

  const started = Date.now();
  try {
    let result: Record<string, unknown>;
    switch (tool.id) {
      case "ai.summarize":
        result = { text: await summarize(c.env, text, String(opts.options.lang ?? "en"), opts.options.length === "detailed" ? "detailed" : "short") };
        break;
      case "ai.translate":
        result = { text: await translate(c.env, text, String(opts.options.target ?? "en")) };
        break;
      case "ai.transcribe":
        result = { ...(await transcribe(c.env, audio)) };
        break;
      default:
        throw new AiFailure(false, `outil sans modèle : ${tool.id}`);
    }
    // Journal sans contenu : outil, durée, taille.
    console.log("ai", tool.id, Date.now() - started, "ms", text.length || audio.length);
    return c.json(result);
  } catch (e) {
    await Promise.all(charges.map((ch) => refund(c.env, ch)));
    console.error("ai_failed", tool.id, e instanceof Error ? e.message : String(e));
    if (e instanceof AiFailure && e.budget) throw unavailable("ai_budget_day", "Cette fonction est très demandée aujourd'hui. Réessayez demain.");
    throw new ApiError(502, "engine_error", "Le service IA n'a pas pu terminer. Votre quota a été rendu.");
  }
});
