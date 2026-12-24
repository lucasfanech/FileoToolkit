import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { PDFCheckBox, PDFDocument, PDFTextField, StandardFonts } from "pdf-lib";
import { unzipSync } from "fflate";

/** Outils ajoutés en 1.1 : chacun est exécuté pour de vrai, puis son résultat est relu. */

const fx = (n: string) => new URL(`../fixtures/${n}`, import.meta.url).pathname;
type Upload = string | { name: string; mimeType: string; buffer: Buffer };

async function open(page: Page, slug: string, files: Upload[], lang = "") {
  await page.goto(`${lang ? `/${lang}` : ""}/tools/${slug}/`);
  await page.evaluate(() => localStorage.setItem("fileo.consent", "essential"));
  await page.waitForSelector("astro-island:not([ssr])", { state: "attached" });
  await add(page, files);
}
async function add(page: Page, files: Upload[]) {
  await page.getByTestId("file-input").first().setInputFiles(files.map((f) => (typeof f === "string" ? { name: f, mimeType: "", buffer: readFileSync(fx(f)) } : f)));
}
async function run(page: Page, info: TestInfo): Promise<{ name: string; bytes: Buffer }> {
  // Aucun texte manquant : une clé non traduite s'afficherait telle quelle.
  await expect(page.locator("main")).not.toContainText(/\b(annot|redact|form|sign|opt|optv|meta|combine|burn|doc)\.[a-z]/);
  await page.getByTestId("run").click();
  await expect(page.getByTestId("save").or(page.getByRole("alert")).first()).toBeVisible({ timeout: 100_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save").first().click()]);
  const bytes = readFileSync((await dl.path())!);
  writeFileSync(info.outputPath(dl.suggestedFilename()), bytes);
  return { name: dl.suggestedFilename(), bytes };
}
const pdf = (name: string, bytes: Uint8Array): Upload => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });

/** PDF de deux pages avec du texte et des métadonnées. */
async function textPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle("Secret title"); doc.setAuthor("Jane Doe"); doc.setCreator("SecretWriter");
  for (const s of ["Quarterly revenue grew by 12 percent.", "Delivery is planned for March."]) doc.addPage([595, 842]).drawText(s, { x: 50, y: 700, size: 18, font });
  return doc.save();
}
async function formPdf() {
  const doc = await PDFDocument.create();
  const p = doc.addPage([595, 842]);
  const form = doc.getForm();
  form.createTextField("name").addToPage(p, { x: 50, y: 700, width: 250, height: 24 });
  form.createCheckBox("agree").addToPage(p, { x: 50, y: 650, width: 18, height: 18 });
  const d = form.createDropdown("country"); d.addOptions(["France", "Spain"]); d.addToPage(p, { x: 50, y: 600, width: 150, height: 24 });
  const r = form.createRadioGroup("size"); r.addOptionToPage("S", p, { x: 50, y: 550, width: 18, height: 18 }); r.addOptionToPage("L", p, { x: 90, y: 550, width: 18, height: 18 });
  return doc.save();
}
/** Texte de chaque page, lu par pdf.js. */
async function readText(b: Buffer): Promise<string[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(b), verbosity: 0 }).promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(" "));
  return out;
}
/** Image de texte net, dessinée dans le navigateur. */
const textImage = (page: Page, lines: string[]) => page.evaluate((ls) => {
  const c = document.createElement("canvas");
  c.width = 1240; c.height = 1754;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000"; g.font = "bold 56px Arial, sans-serif";
  ls.forEach((l, i) => g.fillText(l, 90, 200 + i * 90));
  return c.toDataURL("image/png").split(",")[1];
}, lines).then((s) => Buffer.from(s, "base64"));

/** Largeur, hauteur (matrice comprise) et durée lues dans l'en-tête d'un MP4. */
function mp4(b: Buffer) {
  const mv = b.indexOf("mvhd") + 4;
  const seconds = b.readUInt32BE(mv + 16) / b.readUInt32BE(mv + 12);
  for (let i = b.indexOf("tkhd"); i > 0; i = b.indexOf("tkhd", i + 4)) {
    const w = b.readUInt32BE(i + 4 + 76) / 65536, h = b.readUInt32BE(i + 4 + 80) / 65536;
    if (w) return { w, h, seconds };
  }
  throw new Error("aucune piste vidéo");
}
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const r = (await page.getByTestId("stage").boundingBox())!;
  await page.mouse.move(r.x + r.width * from[0], r.y + r.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * (from[0] + to[0]) / 2, r.y + r.height * (from[1] + to[1]) / 2);
  await page.mouse.move(r.x + r.width * to[0], r.y + r.height * to[1]);
  await page.mouse.up();
}

test.describe("PDF", () => {
  test("PDF en texte", async ({ page }, info) => {
    await open(page, "pdf-to-text", [pdf("report.pdf", await textPdf())]);
    const out = await run(page, info);
    expect(out.name).toBe("report.txt");
    expect(out.bytes.toString()).toMatch(/revenue grew by 12 percent\.[\s\S]*planned for March/);
  });

  test("PDF scanné : le texte devient cherchable, un PDF déjà lisible est refusé", async ({ page }, info) => {
    await page.goto("/");
    const img = await textImage(page, ["HELLO FILEO 2026", "Quick brown fox"]);
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]).drawImage(await doc.embedPng(img), { x: 0, y: 0, width: 595, height: 842 });
    await open(page, "ocr-pdf", [pdf("scan.pdf", await doc.save())]);
    const out = await run(page, info);
    expect((await readText(out.bytes))[0].replace(/\s+/g, " ")).toMatch(/HELLO FILEO 2026.*Quick brown fox/i);
    await open(page, "ocr-pdf", [pdf("report.pdf", await textPdf())]);
    await page.getByTestId("run").click();
    await expect(page.getByRole("alert")).toContainText("already be searched", { timeout: 30_000 });
  });

  test("annoter : surlignage, texte, tampon et logo sur toutes les pages", async ({ page }, info) => {
    await open(page, "annotate-pdf", [pdf("report.pdf", await textPdf())]);
    await expect(page.getByTestId("stage").locator("img")).toBeVisible({ timeout: 30_000 });
    await drag(page, [0.08, 0.145], [0.65, 0.175]);
    await page.getByRole("radio", { name: "Text", exact: true }).click();
    const r = (await page.getByTestId("stage").boundingBox())!;
    await page.getByTestId("stage").click({ position: { x: r.width * 0.1, y: r.height * 0.3 } });
    await page.getByTestId("annot-text").fill("Checked by Léa\n检查完毕");
    await page.getByRole("radio", { name: "Stamp" }).click();
    await page.getByRole("button", { name: "Approved" }).click();
    await page.getByTestId("stage").click({ position: { x: r.width * 0.7, y: r.height * 0.5 } });
    await page.getByRole("radio", { name: "Image or logo" }).click();
    await page.getByTestId("logo").setInputFiles(fx("logo.png"));
    await expect(page.locator("img.h-12")).toBeVisible();
    await page.getByTestId("stage").click({ position: { x: r.width * 0.5, y: r.height * 0.8 } });
    await page.getByLabel("On every page").check();
    await page.screenshot({ path: info.outputPath("editor.png"), fullPage: true });
    const out = await run(page, info);
    expect(await readText(out.bytes)).toHaveLength(2);
    expect(out.bytes.toString("latin1").match(/\/Subtype\s*\/Image/g)!.length).toBeGreaterThan(2);
  });

  test("remplir un formulaire, puis figer les réponses", async ({ page }, info) => {
    const src = pdf("form.pdf", await formPdf());
    await open(page, "fill-pdf-form", [src]);
    await page.getByRole("textbox", { name: "name" }).fill("Zoé Müller");
    await page.getByRole("checkbox", { name: "agree" }).check();
    await page.getByRole("combobox", { name: "country" }).selectOption("Spain");
    await page.getByRole("radio", { name: "size" }).nth(1).check();
    await page.screenshot({ path: info.outputPath("editor.png"), fullPage: true });
    const out = await run(page, info);
    const form = (await PDFDocument.load(out.bytes)).getForm();
    expect((form.getField("name") as PDFTextField).getText()).toBe("Zoé Müller");
    expect((form.getField("agree") as PDFCheckBox).isChecked()).toBe(true);
    expect(form.getDropdown("country").getSelected()).toEqual(["Spain"]);
    expect(form.getRadioGroup("size").getSelected()).toBe("L");

    await open(page, "flatten-pdf", [pdf("filled.pdf", out.bytes)]);
    const flat = await run(page, info);
    expect((await PDFDocument.load(flat.bytes)).getForm().getFields()).toHaveLength(0);
    expect((await readText(flat.bytes))[0]).toContain("Zoé Müller");

    await open(page, "fill-pdf-form", [pdf("plain.pdf", await textPdf())]);
    await expect(page.getByRole("alert")).toContainText("no fillable fields", { timeout: 30_000 });
  });

  test("métadonnées : modifier, puis tout effacer", async ({ page }, info) => {
    await open(page, "pdf-metadata", [pdf("report.pdf", await textPdf())]);
    await expect(page.getByTestId("meta")).toContainText("SecretWriter");
    await expect(page.locator("#opt-title")).toHaveValue("Secret title");
    await page.locator("#opt-title").fill("Rapport 报告");
    const edited = await run(page, info);
    const d = await PDFDocument.load(edited.bytes, { updateMetadata: false });
    expect([d.getTitle(), d.getAuthor()]).toEqual(["Rapport 报告", "Jane Doe"]);
    await open(page, "pdf-metadata", [pdf("report.pdf", await textPdf())]);
    await page.getByRole("radio", { name: "Erase everything" }).click();
    const erased = await run(page, info);
    const e = await PDFDocument.load(erased.bytes, { updateMetadata: false });
    expect([e.getTitle(), e.getAuthor(), e.getCreator(), e.getProducer(), e.getCreationDate()]).toEqual(Array(5).fill(undefined));
    expect(erased.bytes.toString("latin1")).not.toMatch(/Jane|SecretWriter/);
    expect(await readText(erased.bytes)).toHaveLength(2);
  });

  test("filigrane avec un logo", async ({ page }, info) => {
    await open(page, "watermark-pdf", [pdf("report.pdf", await textPdf())]);
    await page.getByRole("radio", { name: "Image or logo" }).click();
    await expect(page.getByTestId("run")).toBeDisabled();
    await page.getByTestId("logo").setInputFiles(fx("logo.png"));
    const out = await run(page, info);
    expect(out.bytes.toString("latin1")).toMatch(/\/Subtype\s*\/Image/);
    expect(await readText(out.bytes)).toHaveLength(2);
  });

  test("signature gardée sur l'appareil et paraphe sur les autres pages", async ({ page }, info) => {
    const src = pdf("contract.pdf", await textPdf());
    await open(page, "sign-pdf", [src]);
    await page.getByRole("radio", { name: "Type", exact: true }).first().click();
    await page.getByPlaceholder("Type your name").fill("Lea Martin");
    await page.getByTestId("save-signature").first().click();
    await page.getByTestId("initials").check();
    await page.getByPlaceholder("Your initials").fill("LM");
    await page.screenshot({ path: info.outputPath("editor.png"), fullPage: true });
    const out = await run(page, info);
    const doc = await PDFDocument.load(out.bytes);
    const images = doc.getPages().map((p) => String(p.node.Resources()?.lookup((p.doc.context as any).obj("XObject"))).length);
    expect(images.every((n) => n > 10)).toBe(true);
    await open(page, "sign-pdf", [src]);
    await page.getByTestId("saved-signature").first().click();
    await expect(page.getByTestId("run")).toBeEnabled();
  });

  test("paraphe seul avec la date : la date est écrite à côté", async ({ page }, info) => {
    const count = async (date: boolean) => {
      await open(page, "sign-pdf", [pdf("contract.pdf", await textPdf())]);
      await page.getByTestId("initials").check();
      await page.getByPlaceholder("Your initials").fill("LM");
      if (date) await page.getByRole("checkbox", { name: /date/i }).check();
      const doc = await PDFDocument.load((await run(page, info)).bytes);
      return doc.context.enumerateIndirectObjects().filter(([, o]) => /\/Subtype \/Image/.test(String((o as any).dict ?? ""))).length;
    };
    expect(await count(true)).toBeGreaterThan(await count(false));
  });
});

test.describe("Images et archives", () => {
  test("masquer une zone", async ({ page }, info) => {
    for (const effect of ["Pixelate", "Blur", "Black box"]) {
      await open(page, "blur-image", ["photo.jpg"]);
      await expect(page.getByTestId("stage").locator("img")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("run")).toBeDisabled();
      await page.getByRole("radio", { name: effect }).click();
      await drag(page, [0.25, 0.25], [0.6, 0.6]);
      const out = await run(page, info);
      writeFileSync(info.outputPath(`${effect}.jpg`), out.bytes);
      expect(out.bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      expect(out.bytes.toString("latin1")).not.toContain("FileoCam");
      if (effect === "Black box") {
        const px = await page.evaluate(async (b64) => {
          const img = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
          const g = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
          g.drawImage(img, 0, 0);
          return [...g.getImageData(img.width * 0.4, img.height * 0.4, 1, 1).data.slice(0, 3)];
        }, out.bytes.toString("base64"));
        expect(Math.max(...px)).toBeLessThan(12);
      }
    }
  });

  test("assembler des images", async ({ page }, info) => {
    for (const layout of ["One below the other", "Side by side", "Grid", "Before / after"]) {
      await open(page, "combine-images", ["photo.jpg", "logo.png"]);
      await page.getByRole("radio", { name: layout }).or(page.locator("#opt-layout")).first().click();
      const out = await run(page, info);
      writeFileSync(info.outputPath(`${layout.replace(/\W/g, "")}.jpg`), out.bytes);
      expect(out.bytes.length).toBeGreaterThan(5000);
    }
  });

  test("ZIP protégé, rouvert avec le mot de passe", async ({ page }, info) => {
    await open(page, "create-zip", ["logo.png", "photo.webp"]);
    await page.locator("#pw").fill("s3cret é");
    const out = await run(page, info);
    expect(() => unzipSync(new Uint8Array(out.bytes))).toThrow();
    const zip = { name: "locked.zip", mimeType: "application/zip", buffer: out.bytes };
    await open(page, "extract-archive", [zip]);
    await page.locator("#pw").fill("s3cret é");
    await page.getByTestId("run").click();
    await expect(page.getByText("photo.webp").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
});

test.describe("Vidéo et audio", () => {
  test("pivoter, recadrer, accélérer", async ({ page }, info) => {
    const src = mp4(readFileSync(fx("clip.mp4")));
    await open(page, "rotate-video", ["clip.mp4"]);
    const a = mp4((await run(page, info)).bytes);
    expect([a.w, a.h]).toEqual([src.h, src.w]);
    await open(page, "crop-video", ["clip.mp4"]);
    const b = mp4((await run(page, info)).bytes);
    expect(b.w).toBe(b.h);
    await open(page, "change-video-speed", ["clip.mp4"]);
    await page.getByRole("radio", { name: "2×" }).or(page.locator("#opt-speed")).first().click();
    if (await page.locator("#opt-speed").count()) await page.locator("#opt-speed").selectOption("2");
    const c = mp4((await run(page, info)).bytes);
    expect(Math.abs(c.seconds - src.seconds / 2)).toBeLessThan(0.25);
  });

  test("fusionner deux vidéos", async ({ page }, info) => {
    await open(page, "merge-videos", ["clip.mp4"]);
    await expect(page.getByTestId("run")).toBeDisabled();
    await add(page, ["clip.mp4"]);
    const out = mp4((await run(page, info)).bytes);
    expect(Math.abs(out.seconds - 2 * mp4(readFileSync(fx("clip.mp4"))).seconds)).toBeLessThan(0.4);
  });

  test("fusionner, normaliser et accélérer un son", async ({ page }, info) => {
    await open(page, "merge-audio", ["tone.wav", "tone.wav"]);
    expect((await run(page, info)).bytes.length).toBeGreaterThan(10_000);
    for (const slug of ["normalize-audio", "change-audio-speed"]) {
      await open(page, slug, ["tone.wav"]);
      expect((await run(page, info)).bytes.length).toBeGreaterThan(3_000);
    }
  });
});
