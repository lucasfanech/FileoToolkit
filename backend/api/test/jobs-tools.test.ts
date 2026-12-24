import { describe, expect, it } from "vitest";
import { call, guest, RUNNER, testEnv } from "./helpers";

type Json = Record<string, any>;

describe("nouveaux outils serveur", () => {
  it("convertit un document dans la même famille seulement, CSV compris", async () => {
    const { token } = await guest();
    const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const create = (mime: string, to: string, size = 20) => call("/v1/jobs", { method: "POST", token, json: { tool: "document.convert", options: { to }, input: { mime, size } } });
    expect((await create(DOCX, "xlsx")).status).toBe(400);
    expect((await create(DOCX, "docx")).status).toBe(400);
    expect((await create(DOCX, "odt")).status).toBe(201);

    // Un « CSV » binaire est refusé, un vrai CSV est accepté.
    const bad = (await (await create("text/csv", "xlsx")).json()) as Json;
    await testEnv.FILES.put(`in/${bad.id}/input.csv`, new Uint8Array([1, 0, 2, 0, 3, 0]));
    expect((await call(`/v1/jobs/${bad.id}/start`, { method: "POST", token })).status).toBe(415);
    const ok = (await (await create("text/csv", "xlsx")).json()) as Json;
    await testEnv.FILES.put(`in/${ok.id}/input.csv`, "nom;prix\nCafé;2,50\n");
    expect((await call(`/v1/jobs/${ok.id}/start`, { method: "POST", token })).status).toBe(202);
    const claim = (await (await call(`/internal/jobs/${ok.id}/claim`, { method: "POST", headers: RUNNER })).json()) as Json;
    expect(claim.input.ext).toBe("csv");
    expect(claim.output.ext).toBe("xlsx");
  });

  it("extrait un RAR côté serveur et efface le mot de passe dès la fin", async () => {
    const { token } = await guest();
    const j = (await (await call("/v1/jobs", { method: "POST", token, json: { tool: "archive.extract", options: { password: "secret-42" }, input: { mime: "application/vnd.rar", size: 20 } } })).json()) as Json;
    await testEnv.FILES.put(`in/${j.id}/input.rar`, new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0, 0]));
    expect((await call(`/v1/jobs/${j.id}/start`, { method: "POST", token })).status).toBe(202);
    const claim = (await (await call(`/internal/jobs/${j.id}/claim`, { method: "POST", headers: RUNNER })).json()) as Json;
    expect(claim).toMatchObject({ engine: "unarchive", options: { password: "secret-42" }, output: { ext: "zip", mime: "application/zip" } });
    await call(`/internal/jobs/${j.id}/fail`, { method: "POST", headers: RUNNER, json: { errorCode: "archive_password", refundable: true } });
    const row = await testEnv.DB.prepare("SELECT options_json, error_code FROM jobs WHERE id = ?1").bind(j.id).first<Json>();
    expect(row).toEqual({ options_json: "{}", error_code: "archive_password" });
  });
});
