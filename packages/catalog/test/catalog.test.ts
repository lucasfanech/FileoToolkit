import { describe, expect, it } from "vitest";
import { catalog, findTool, isServerTool, runsOnVps, toolsFor, validateOptions } from "../src/index.js";

describe("catalogue", () => {
  it("a des identifiants uniques", () => {
    const ids = catalog.tools.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("donne un moteur à chaque outil serveur", () => {
    for (const t of catalog.tools) {
      if (t.execution !== "local") expect(t.engine, t.id).toBeDefined();
    }
  });

  it("envoie la suppression de fond vers Cloudflare Images, pas vers le VPS", () => {
    const t = findTool(catalog, "image.remove-background")!;
    expect(isServerTool(t)).toBe(true);
    expect(runsOnVps(t)).toBe(false);
    expect(t.access).toBe("ai");
  });

  it("exécute les outils IA de texte dans le Worker via Workers AI", () => {
    const ids = ["audio.transcribe", "document.summarize", "document.translate", "image.ocr"];
    for (const id of ids) {
      const t = findTool(catalog, id)!;
      expect(t, id).toBeDefined();
      expect(t.engine, id).toBe("workers-ai");
      expect(t.access, id).toBe("ai");
      expect(t.family, id).toBe("ai");
      expect(runsOnVps(t), id).toBe(false);
      expect(isServerTool(t), id).toBe(true);
    }
    expect(validateOptions(findTool(catalog, "audio.transcribe")!, { to: "srt" })).toEqual({ ok: true, options: { to: "srt" } });
    expect(validateOptions(findTool(catalog, "document.translate")!, { target: "xx" }).ok).toBe(false);
    expect(validateOptions(findTool(catalog, "document.summarize")!, {})).toEqual({ ok: true, options: { length: "short", lang: "en" } });
  });

  it("compte 40 outils sur Android et 39 sur le web", () => {
    expect(toolsFor(catalog, "android")).toHaveLength(40);
    expect(toolsFor(catalog, "web")).toHaveLength(39);
  });

  it("valide les options et applique les valeurs par défaut", () => {
    const t = findTool(catalog, "pdf.compress")!;
    expect(validateOptions(t, {})).toEqual({ ok: true, options: { level: "recommended" } });
    expect(validateOptions(t, { level: "extreme" })).toEqual({ ok: true, options: { level: "extreme" } });
    expect(validateOptions(t, { level: "max" }).ok).toBe(false);
    expect(validateOptions(t, { foo: 1 }).ok).toBe(false);
  });

  it("refuse un entier hors bornes", () => {
    const t = findTool(catalog, "video.compress")!;
    expect(validateOptions(t, { targetMb: 0 }).ok).toBe(false);
    expect(validateOptions(t, { targetMb: 8 })).toEqual({ ok: true, options: { targetMb: 8 } });
  });
});

describe("outils locaux", () => {
  it("donne une icône et un slug unique à chaque outil activé", () => {
    const enabled = catalog.tools.filter((t) => t.enabled);
    for (const t of enabled) {
      expect(t.icon, t.id).toBeTruthy();
      expect(t.slug, t.id).toMatch(/^[a-z0-9-]+$/);
    }
    const slugs = enabled.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("refuse d'envoyer un outil local au serveur", () => {
    expect(isServerTool(findTool(catalog, "pdf.merge")!)).toBe(false);
  });

  it("réserve le scanner à Android", () => {
    expect(toolsFor(catalog, "web").some((t) => t.id === "scan.document")).toBe(false);
    expect(toolsFor(catalog, "android").some((t) => t.id === "scan.document")).toBe(true);
  });
});
