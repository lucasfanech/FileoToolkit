import catalogJson from "../tools.json" with { type: "json" };

/** Où tourne un outil. Voir le cahier des charges, « Local ou serveur : la règle ». */
export type Execution = "local" | "server" | "local_or_server";
export type Priority = "MVP" | "V2" | "V3";

/**
 * Moteur qui exécute un outil serveur.
 * - cf-images : Cloudflare Images, appelé directement par le Worker (synchrone).
 * - workers-ai : Cloudflare Workers AI, appelé par le Worker sur du texte ou un son
 *   préparé par le client (POST /v1/ai/run), sans fichier dans R2.
 * - les autres : conteneur jetable sur le VPS, via la file Queues.
 */
export type Engine =
  | "cf-images"
  | "workers-ai"
  | "libreoffice"
  | "ffmpeg"
  | "ghostscript"
  | "qpdf"
  | "imagemagick"
  | "unarchive"
  | "calibre";

/**
 * Qui peut lancer l'outil côté serveur.
 * - account : un compte (invité ou Google), dans la limite du quota serveur gratuit.
 * - ai : Premium, ou un crédit gagné en regardant une pub récompensée.
 * - premium : réservé au Premium.
 */
export type Access = "account" | "ai" | "premium";

export type ToolOption =
  | { type: "enum"; values: string[]; default: string }
  | { type: "int"; min: number; max: number; default: number }
  | { type: "bool"; default: boolean }
  | { type: "string"; maxLength: number; default?: string };

export interface Tool {
  id: string;
  family: string;
  name: { fr: string; en: string };
  execution: Execution;
  priority: Priority;
  enabled: boolean;
  engine?: Engine;
  access?: Access;
  inputs: { mime: string[]; maxFiles: number };
  output: { mime: string; ext: string };
  options: Record<string, ToolOption>;
  timeoutSec?: number;
  /** Icône Material Symbols, partagée par le site et l'app. */
  icon?: string;
  /** Segment d'URL de la page de l'outil sur le site (anglais, stable). */
  slug?: string;
  /** Où l'outil apparaît. Absent : partout. */
  platforms?: Platform[];
  /**
   * Plateformes où l'exécution serveur existe pour un outil « local_or_server ». Absent : partout.
   * Ailleurs l'outil reste local (ex. RAR et 7z : le navigateur sait les ouvrir, pas l'app Android).
   */
  serverOn?: Platform[];
  /** Mis en avant sur l'accueil. */
  popular?: boolean;
}

export type Platform = "web" | "android";

export interface Catalog {
  version: number;
  updatedAt: string;
  tools: Tool[];
}

export const catalog = catalogJson as unknown as Catalog;

export function findTool(c: Catalog, id: string): Tool | undefined {
  return c.tools.find((t) => t.id === id);
}

export function isServerTool(t: Tool): boolean {
  return t.execution !== "local" && t.engine !== undefined;
}

/** Le moteur tourne-t-il sur le VPS (donc via la file) ? */
export function runsOnVps(t: Tool): boolean {
  return isServerTool(t) && t.engine !== "cf-images" && t.engine !== "workers-ai";
}

/** Outil IA appelé directement (POST /v1/ai/run), sans tâche ni fichier stocké. */
export function runsOnWorkersAi(t: Tool): boolean {
  return t.execution !== "local" && t.engine === "workers-ai";
}

/**
 * Valide et complète les options envoyées par le client.
 * Renvoie les options normalisées, ou une liste d'erreurs.
 */
export function validateOptions(
  t: Tool,
  input: Record<string, unknown> | undefined,
): { ok: true; options: Record<string, string | number | boolean> } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const out: Record<string, string | number | boolean> = {};
  const given = input ?? {};
  for (const key of Object.keys(given)) {
    if (!(key in t.options)) errors.push(`option inconnue : ${key}`);
  }
  for (const [key, spec] of Object.entries(t.options)) {
    const v = given[key];
    if (v === undefined) {
      if ("default" in spec && spec.default !== undefined) out[key] = spec.default;
      continue;
    }
    switch (spec.type) {
      case "enum":
        if (typeof v !== "string" || !spec.values.includes(v)) errors.push(`${key} doit valoir ${spec.values.join(", ")}`);
        else out[key] = v;
        break;
      case "int":
        if (typeof v !== "number" || !Number.isInteger(v) || v < spec.min || v > spec.max)
          errors.push(`${key} doit être un entier entre ${spec.min} et ${spec.max}`);
        else out[key] = v;
        break;
      case "bool":
        if (typeof v !== "boolean") errors.push(`${key} doit être un booléen`);
        else out[key] = v;
        break;
      case "string":
        if (typeof v !== "string" || v.length > spec.maxLength) errors.push(`${key} : texte de ${spec.maxLength} caractères maximum`);
        else out[key] = v;
        break;
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, options: out };
}

/** Outils visibles sur une plateforme (activés et disponibles). */
export function toolsFor(c: Catalog, platform: Platform): Tool[] {
  return c.tools
    .filter((t) => t.enabled && (!t.platforms || t.platforms.includes(platform)))
    .map((t) => (t.execution === "local_or_server" && t.serverOn && !t.serverOn.includes(platform) ? { ...t, execution: "local" as const } : t));
}

/* ---------- Conversion de documents : on reste dans la même famille ---------- */

export type DocumentKind = "text" | "sheet" | "slides";
const DOCUMENT_KIND: Record<string, DocumentKind> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "text",
  "application/msword": "text",
  "application/vnd.oasis.opendocument.text": "text",
  "application/rtf": "text",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "sheet",
  "application/vnd.ms-excel": "sheet",
  "application/vnd.oasis.opendocument.spreadsheet": "sheet",
  "text/csv": "sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "slides",
  "application/vnd.ms-powerpoint": "slides",
  "application/vnd.oasis.opendocument.presentation": "slides",
};
/** Format identique à l'entrée : inutile de le proposer. */
const SAME_FORMAT: Record<string, string> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "text/csv": "csv",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.oasis.opendocument.presentation": "odp",
};
const DOCUMENT_TARGETS: Record<DocumentKind, string[]> = { text: ["docx", "odt"], sheet: ["xlsx", "ods", "csv"], slides: ["pptx", "odp"] };

/** Formats de sortie possibles pour un document : un texte ne devient pas un tableur. */
export function documentTargets(mime: string): string[] {
  const kind = DOCUMENT_KIND[mime];
  return kind ? DOCUMENT_TARGETS[kind].filter((x) => x !== SAME_FORMAT[mime]) : [];
}
