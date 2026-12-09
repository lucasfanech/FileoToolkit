import { expect, test, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";

/**
 * Outils IA. L'OCR tourne pour de vrai (tesseract.js, modèles servis par jsDelivr).
 * Résumé, traduction et transcription : l'API est simulée (page.route), le reste
 * (extraction du texte, ffmpeg.wasm, affichage) est réel.
 */

const fx = (n: string) => new URL(`../fixtures/${n}`, import.meta.url).pathname;

const ME = {
  id: "u1", kind: "google", email: null, plan: "free", ads: true,
  quotas: { serverJobs: { used: 0, limit: 3 }, ai: { used: 0, limit: 0, unlockWithReward: true }, rewardCredits: 1 },
};

/** Session simulée + réponse de POST /v1/ai/run. Renvoie les corps envoyés. */
async function mockApi(page: Page, answer: (body: any) => { status?: number; json: unknown }) {
  const sent: any[] = [];
  await page.route(/\/v1\/me\/?$/, (r: Route) => r.fulfill({ json: ME }));
  await page.route(/\/v1\/ai\/run$/, async (r: Route) => {
    const body = r.request().postDataJSON();
    sent.push(body);
    const a = answer(body);
    await r.fulfill({ status: a.status ?? 200, json: a.json });
  });
  // Toute autre requête vers l'API échoue : rien ne doit partir ailleurs.
  await page.route(/fileo-api\.alpinecode\.tech\/(?!v1\/(me|ai\/run))/, (r: Route) => r.fulfill({ status: 500, json: {} }));
  return sent;
}

async function open(page: Page, slug: string, lang = "") {
  await page.goto(`${lang ? `/${lang}` : ""}/tools/${slug}/`);
  await page.evaluate(() => {
    localStorage.setItem("fileo.consent", "essential");
    localStorage.setItem("fileo.token", "test-token");
  });
  await page.reload();
  await page.waitForSelector("astro-island:not([ssr])", { state: "attached" });
}

async function saveText(page: Page): Promise<{ name: string; text: string }> {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save").click()]);
  return { name: dl.suggestedFilename(), text: readFileSync((await dl.path())!, "utf8") };
}

function docx(paragraphs: string[]): Buffer {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join("");
  return Buffer.from(
    zipSync({
      "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
      "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`),
    }),
  );
}

test.describe("Outils IA", () => {
  test("OCR : lit le texte d'une image générée, le montre et le copie", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "image-to-text");
    // Image de texte net, dessinée dans le navigateur.
    const png = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 900; c.height = 220;
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#000"; g.font = "bold 56px Arial, sans-serif";
      g.fillText("HELLO FILEO 2026", 40, 90);
      g.fillText("Quick brown fox", 40, 170);
      return c.toDataURL("image/png").split(",")[1];
    });
    await page.getByTestId("file-input").first().setInputFiles({ name: "note.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await page.getByTestId("run").click();
    const text = page.getByTestId("result-text");
    await expect(text).toContainText(/HELLO\s+FILEO\s+2026/i, { timeout: 90_000 });
    await expect(text).toContainText(/brown fox/i);
    await page.getByTestId("copy").click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/HELLO FILEO/i);
    const out = await saveText(page);
    expect(out.name).toBe("note.txt");
    expect(out.text).toMatch(/brown fox/i);
  });

  test("résumer un TXT : texte extrait envoyé, résumé dans la langue de l'interface", async ({ page }) => {
    const sent = await mockApi(page, () => ({ json: { text: "- Le budget augmente de 12 %.\n- Livraison en mars." } }));
    await open(page, "summarize-document", "fr");
    await page.getByTestId("file-input").first().setInputFiles({ name: "rapport.txt", mimeType: "text/plain", buffer: Buffer.from("Rapport annuel.\n\nLe budget augmente de 12 %. La livraison est prévue en mars.") });
    await page.getByRole("radio", { name: "Détaillé" }).click();
    await page.getByTestId("run").click();
    await expect(page.getByTestId("result-text")).toContainText("Livraison en mars.", { timeout: 30_000 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ tool: "ai.summarize", options: { length: "detailed", lang: "fr" } });
    expect(sent[0].text).toContain("Le budget augmente de 12 %.");
    const out = await saveText(page);
    expect(out.name).toBe("rapport_summary.txt");
    expect(out.text).toContain("Le budget augmente");
  });

  test("résumer un PDF : texte lu par pdf.js ; un PDF scanné est refusé sans appel", async ({ page }) => {
    const sent = await mockApi(page, () => ({ json: { text: "Résumé." } }));
    await open(page, "summarize-document");
    // sample.pdf ne contient que des images : aucun texte, rien n'est envoyé.
    await page.getByTestId("file-input").first().setInputFiles(fx("sample.pdf"));
    await page.getByTestId("run").click();
    await expect(page.getByRole("alert")).toContainText("Image to text (OCR)", { timeout: 30_000 });
    expect(sent).toHaveLength(0);

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText("Quarterly revenue grew by 12 percent.", { x: 50, y: 700, size: 14, font });
    doc.addPage().drawText("Delivery is planned for March.", { x: 50, y: 700, size: 14, font });
    await page.getByTestId("file-input").first().setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) });
    await page.getByTestId("run").click();
    await expect(page.getByTestId("result-text")).toContainText("Résumé.", { timeout: 30_000 });
    expect(sent[0].options).toEqual({ length: "short", lang: "en" });
    expect(sent[0].text).toContain("Quarterly revenue grew by 12 percent.");
    expect(sent[0].text).toContain("Delivery is planned for March.");
  });

  test("traduire un DOCX vers la langue choisie", async ({ page }) => {
    const sent = await mockApi(page, (b) => ({ json: { text: `[${b.options.target}] Hallo Welt` } }));
    await open(page, "translate-document");
    await page.getByTestId("file-input").first().setInputFiles({ name: "lettre.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docx(["Bonjour le monde", "Deuxième &amp; dernier paragraphe"]) });
    await page.locator("#opt-target").selectOption("de");
    await page.getByTestId("run").click();
    await expect(page.getByTestId("result-text")).toContainText("[de] Hallo Welt", { timeout: 30_000 });
    expect(sent[0].tool).toBe("ai.translate");
    expect(sent[0].options).toEqual({ target: "de" });
    expect(sent[0].text).toBe("Bonjour le monde\nDeuxième & dernier paragraphe");
    expect((await saveText(page)).name).toBe("lettre_de.txt");
  });

  test("transcrire un son : MP3 envoyé, texte et SRT", async ({ page }) => {
    const sent = await mockApi(page, () => ({ json: { text: "Bonjour à tous.", srt: "1\n00:00:00,000 --> 00:00:01,500\nBonjour à tous.\n", language: "fr", duration: 1.5 } }));
    await open(page, "transcribe-audio");
    await page.getByTestId("file-input").first().setInputFiles(fx("tone.wav"));
    await page.getByTestId("run").click();
    await expect(page.getByTestId("result-text")).toContainText("Bonjour à tous.", { timeout: 90_000 });
    const mp3 = Buffer.from(sent[0].audio, "base64");
    expect(mp3.subarray(0, 3).toString("latin1") === "ID3" || mp3[0] === 0xff).toBe(true);
    await expect(page.getByText("tone.srt")).toBeVisible();
    await expect(page.getByText("tone.txt")).toBeVisible();
  });

  test("sans crédit : la fenêtre IA propose le Premium", async ({ page }) => {
    await mockApi(page, () => ({ status: 403, json: { error: { code: "reward_required", message: "x" } } }));
    await open(page, "summarize-document");
    await page.getByTestId("file-input").first().setInputFiles({ name: "a.md", mimeType: "text/markdown", buffer: Buffer.from("# Titre\n\nUn paragraphe.") });
    await page.getByTestId("run").click();
    await expect(page.getByText(/AI tools are included in Premium/)).toBeVisible();
  });

  test("la famille IA apparaît dans le catalogue", async ({ page }) => {
    await page.goto("/fr/tools/");
    await expect(page.locator("section#ai [data-tool]")).toHaveCount(4);
    await expect(page.locator("section#ai h2")).toContainText("IA");
  });
});
