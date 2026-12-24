import { describe, expect, it } from "vitest";
import { catalog, documentTargets, findTool, isServerTool, runsOnVps, runsOnWorkersAi, toolsFor, validateOptions } from "../src/index.js";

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

  it("envoie les outils IA texte et son vers Workers AI, jamais vers le VPS", () => {
    for (const id of ["ai.summarize", "ai.translate", "ai.transcribe", "ai.ask", "ai.rewrite", "ai.extract-data", "ai.subtitles", "ai.summarize-audio"]) {
      const t = findTool(catalog, id)!;
      expect(runsOnWorkersAi(t), id).toBe(true);
      expect(runsOnVps(t), id).toBe(false);
      expect(t.access, id).toBe("ai");
    }
    const ocr = findTool(catalog, "ai.ocr")!;
    expect(ocr.execution).toBe("local");
    expect(isServerTool(ocr)).toBe(false);
    expect(validateOptions(findTool(catalog, "ai.translate")!, { target: "ja" })).toEqual({ ok: true, options: { target: "ja" } });
    expect(validateOptions(findTool(catalog, "ai.translate")!, { target: "xx" }).ok).toBe(false);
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

  it("n'utilise le serveur pour les archives que sur Android", () => {
    expect(toolsFor(catalog, "web").find((t) => t.id === "archive.extract")!.execution).toBe("local");
    expect(toolsFor(catalog, "android").find((t) => t.id === "archive.extract")!.execution).toBe("local_or_server");
    expect(runsOnVps(findTool(catalog, "archive.extract")!)).toBe(true);
  });

  it("garde un document dans sa famille", () => {
    expect(documentTargets("application/vnd.oasis.opendocument.text")).toEqual(["docx"]);
    expect(documentTargets("text/csv")).toEqual(["xlsx", "ods"]);
    expect(documentTargets("application/vnd.ms-powerpoint")).toEqual(["pptx", "odp"]);
    expect(documentTargets("application/pdf")).toEqual([]);
  });

  it("réserve le scanner à Android", () => {
    expect(toolsFor(catalog, "web").some((t) => t.id === "scan.document")).toBe(false);
    expect(toolsFor(catalog, "android").some((t) => t.id === "scan.document")).toBe(true);
  });
});
