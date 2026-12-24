import { describe, expect, it } from "vitest";
import { detectCsv, EngineUnavailable, parseFfmpegProgress, planFor, VIDEO_BITRATE, videoBitrateFor } from "./engines.js";

describe("moteurs", () => {
  it("compresse un PDF avec Ghostscript en mode sûr", () => {
    const p = planFor("pdf.compress", "ghostscript", { level: "extreme" }, "pdf", "pdf");
    expect(p.steps[0]).toContain("-dPDFSETTINGS=/screen");
    expect(p.steps[0]).toContain("-dSAFER");
    expect(p.output).toBe("/work/out.pdf");
  });

  it("convertit un document Office avec LibreOffice", () => {
    const p = planFor("pdf.from-office", "libreoffice", {}, "docx", "pdf");
    expect(p.steps[0]?.slice(-5)).toEqual(["--convert-to", "pdf", "--outdir", "/work", "/work/in.docx"]);
    expect(p.output).toBe("/work/in.pdf");
  });

  it("lit un CSV avec le bon séparateur et le bon encodage", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(detectCsv(enc("nom;prix\nCafé;2,50\nThé;1,20\n"))).toEqual({ separator: 59, charset: 76 });
    expect(detectCsv(enc('a,b\n"x;y;z",2\n'))).toEqual({ separator: 44, charset: 76 });
    expect(detectCsv(enc("a\tb\n1\t2"))).toEqual({ separator: 9, charset: 76 });
    expect(detectCsv(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x3b, 0x31]))).toEqual({ separator: 59, charset: 1 });
    // Caractère UTF-8 coupé à la fin de l'extrait : toujours de l'UTF-8.
    expect(detectCsv(enc("é;1").slice(0, 1)).charset).toBe(76);
    expect(planFor("document.convert", "libreoffice", { to: "xlsx" }, "csv", "xlsx", { separator: 59, charset: 76 }).steps[0]).toContain("--infilter=CSV:59,34,76,1");
  });

  it("incruste des sous-titres et extrait une archive sans rien d'utilisateur en argument", () => {
    const p = planFor("video.burn-subtitles", "ffmpeg", { subSize: "large" }, "mkv", "mp4");
    expect(p.steps[0]!.find((a) => a.startsWith("subtitles="))).toContain("FontSize=23");
    expect(() => planFor("video.burn-subtitles", "ffmpeg", { subSize: "x'" }, "mkv", "mp4")).toThrow();
    const a = planFor("archive.extract", "unarchive", { password: "secret" }, "rar", "zip");
    expect(a.steps).toEqual([["fileo-unarchive", "/work/in.rar"]]);
  });

  it("vise une taille cible pour la vidéo", () => {
    const p = planFor("video.compress", "ffmpeg", { targetMb: 25 }, "mov", "mp4");
    expect(p.steps[0]).toContain(VIDEO_BITRATE);
    // 25 Mo pour 60 s : environ 3 146 kbit/s de vidéo.
    expect(videoBitrateFor(25, 60)).toBe("3146k");
    expect(videoBitrateFor(1, 3600)).toBe("150k");
  });

  it("refuse une extension douteuse et un moteur absent", () => {
    expect(() => planFor("pdf.compress", "ghostscript", {}, "pdf;rm", "pdf")).toThrow();
    expect(() => planFor("document.ebook-convert", "calibre", {}, "epub", "mobi")).toThrow(EngineUnavailable);
  });

  it("lit la progression de ffmpeg", () => {
    expect(parseFfmpegProgress("frame=10\nout_time_us=30000000\nprogress=continue", 60)).toBe(50);
    expect(parseFfmpegProgress("rien", 60)).toBeNull();
  });
});
