import { describe, expect, it } from "vitest";
import { EngineUnavailable, parseFfmpegProgress, planFor, VIDEO_BITRATE, videoBitrateFor } from "./engines.js";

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
