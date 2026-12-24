import { expect, test, type Page } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { unzipSync } from "fflate";

const fx = (n: string) => new URL(`../fixtures/${n}`, import.meta.url).pathname;

async function open(page: Page, slug: string, lang = "") {
  await page.goto(`${lang ? `/${lang}` : ""}/tools/${slug}/`);
  await page.evaluate(() => localStorage.setItem("fileo.consent", "essential"));
  // Attendre l'hydratation de l'îlot avant d'envoyer des fichiers.
  await page.waitForSelector("astro-island:not([ssr])", { state: "attached" });
}
async function pick(page: Page, files: string[]) {
  await page.getByTestId("file-input").first().setInputFiles(files.map(fx));
}
/** Lance l'outil et renvoie le fichier téléchargé. */
async function runAndSave(page: Page): Promise<{ name: string; bytes: Buffer }> {
  await page.getByTestId("run").click();
  await expect(page.getByTestId("save")).toBeVisible({ timeout: 90_000 });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save").click()]);
  const path = await dl.path();
  return { name: dl.suggestedFilename(), bytes: readFileSync(path!) };
}
const pages = async (b: Buffer) => (await PDFDocument.load(b, { ignoreEncryption: true })).getPageCount();
const magic = (b: Buffer, s: string) => b.subarray(0, s.length).toString("latin1") === s;

test.describe("PDF", () => {
  test("fusionner deux PDF", async ({ page }) => {
    await open(page, "merge-pdf");
    await pick(page, ["sample.pdf", "sample.pdf"]);
    const out = await runAndSave(page);
    expect(await pages(out.bytes)).toBe(6);
  });

  test("diviser par plages (ZIP de 2 fichiers)", async ({ page }) => {
    await open(page, "split-pdf");
    await pick(page, ["sample.pdf"]);
    await page.locator("#opt-ranges").fill("1, 2-3");
    const out = await runAndSave(page);
    expect(out.name).toMatch(/\.zip$/);
    const files = unzipSync(new Uint8Array(out.bytes));
    expect(Object.keys(files)).toHaveLength(2);
    expect(await pages(Buffer.from(files[Object.keys(files)[1]]))).toBe(2);
  });

  test("compresser garde le texte et réduit la taille", async ({ page }) => {
    await open(page, "compress-pdf");
    await pick(page, ["sample.pdf"]);
    const out = await runAndSave(page);
    expect(out.bytes.length).toBeLessThan(statSync(fx("sample.pdf")).size * 0.8);
    expect(await pages(out.bytes)).toBe(3);
    await expect(page.getByText(/−\d+ %/)).toBeVisible();
  });

  test("protéger puis retirer le mot de passe (qpdf)", async ({ page }) => {
    await open(page, "protect-pdf");
    await pick(page, ["sample.pdf"]);
    await page.locator("#pw").fill("s3cret!");
    await page.locator("#pw2").fill("s3cret!");
    const locked = await runAndSave(page);
    expect(locked.bytes.toString("latin1")).toContain("/Encrypt");
    await expect(PDFDocument.load(locked.bytes)).rejects.toThrow();

    await open(page, "unlock-pdf");
    await page.getByTestId("file-input").first().setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: locked.bytes });
    await page.locator("#pw").fill("wrong");
    await page.getByTestId("run").click();
    await expect(page.getByRole("alert")).toContainText("Wrong password", { timeout: 30_000 });
    await page.getByTestId("file-input").first().setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: locked.bytes });
    await page.locator("#pw").fill("s3cret!");
    const open_ = await runAndSave(page);
    expect(await pages(open_.bytes)).toBe(3);
  });

  test("PDF en images", async ({ page }) => {
    await open(page, "pdf-to-jpg");
    await pick(page, ["sample.pdf"]);
    const out = await runAndSave(page);
    const files = unzipSync(new Uint8Array(out.bytes));
    expect(Object.keys(files)).toHaveLength(3);
    expect(Buffer.from(Object.values(files)[0]).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  test("images en PDF", async ({ page }) => {
    await open(page, "jpg-to-pdf");
    await pick(page, ["photo.jpg", "logo.png"]);
    const out = await runAndSave(page);
    expect(await pages(out.bytes)).toBe(2);
  });

  test("filigrane et numéros de page", async ({ page }) => {
    await open(page, "watermark-pdf");
    await pick(page, ["sample.pdf"]);
    const a = await runAndSave(page);
    expect(await pages(a.bytes)).toBe(3);
    await open(page, "add-page-numbers");
    await pick(page, ["sample.pdf"]);
    const b = await runAndSave(page);
    expect(await pages(b.bytes)).toBe(3);
  });

  test("extraire des pages par vignettes", async ({ page }) => {
    await open(page, "extract-pdf-pages");
    await pick(page, ["sample.pdf"]);
    await page.getByRole("button", { name: "Page 2" }).click();
    const out = await runAndSave(page);
    expect(await pages(out.bytes)).toBe(1);
  });

  test("signer (signature tapée)", async ({ page }) => {
    await open(page, "sign-pdf");
    await pick(page, ["sample.pdf"]);
    await page.getByRole("radio", { name: "Type" }).click();
    await page.getByPlaceholder("Type your name").fill("Lucas");
    const out = await runAndSave(page);
    expect(out.bytes.length).toBeGreaterThan(statSync(fx("sample.pdf")).size * 0.5);
  });
});

test.describe("Images", () => {
  test("convertir JPG en PNG, WebP et AVIF", async ({ page }) => {
    for (const [fmt, sig] of [["png", "\x89PNG"], ["webp", "RIFF"], ["avif", ""]] as const) {
      await open(page, "convert-image");
      await pick(page, ["photo.jpg"]);
      await page.locator("#opt-to").selectOption(fmt);
      const out = await runAndSave(page);
      expect(out.name).toBe(`photo.${fmt}`);
      if (sig) expect(magic(out.bytes, sig)).toBe(true);
      else expect(out.bytes.subarray(4, 12).toString("latin1")).toContain("ftypavif");
    }
  });

  test("compresser sous une taille cible", async ({ page }) => {
    await open(page, "compress-image");
    await pick(page, ["photo.jpg"]);
    await page.getByRole("radio", { name: "Target size" }).click();
    await page.locator("#opt-targetKb").fill("80");
    const out = await runAndSave(page);
    expect(out.bytes.length).toBeLessThanOrEqual(80 * 1024);
  });

  test("supprimer EXIF et GPS sans réencoder", async ({ page }) => {
    await open(page, "remove-exif");
    await pick(page, ["photo.jpg"]);
    const out = await runAndSave(page);
    const txt = out.bytes.toString("latin1");
    expect(txt).not.toContain("FileoCam");
    expect(out.bytes.length).toBeLessThan(statSync(fx("photo.jpg")).size);
  });

  test("voir les métadonnées et la position GPS", async ({ page }) => {
    await open(page, "exif-viewer");
    await pick(page, ["photo.jpg"]);
    await expect(page.getByText("FileoCam Model X")).toBeVisible();
    await expect(page.getByRole("link", { name: "View on map" })).toHaveAttribute("href", /openstreetmap/);
  });

  test("photo de formulaire aux dimensions exactes", async ({ page }) => {
    await open(page, "form-photo-resizer");
    await pick(page, ["photo.jpg"]);
    const out = await runAndSave(page);
    expect(out.bytes.length).toBeLessThanOrEqual(100 * 1024);
    // Dimensions lues dans le marqueur SOF du JPEG.
    const b = out.bytes;
    let i = 2;
    while (i < b.length && !(b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2)) i += 2 + b.readUInt16BE(i + 2);
    expect([b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]).toEqual([413, 531]);
  });
});

test.describe("Archives, QR, infos", () => {
  test("créer puis extraire un ZIP", async ({ page }) => {
    await open(page, "create-zip");
    await pick(page, ["logo.png", "photo.webp"]);
    const out = await runAndSave(page);
    expect(Object.keys(unzipSync(new Uint8Array(out.bytes))).sort()).toEqual(["logo.png", "photo.webp"]);

    await open(page, "extract-archive");
    await pick(page, ["archive.zip"]);
    await page.getByTestId("run").click();
    await expect(page.getByText("docs/readme.md")).toBeVisible({ timeout: 30_000 });
  });

  test("extraire un ZIP protégé par mot de passe", async ({ page }) => {
    await open(page, "extract-archive");
    await pick(page, ["locked.zip"]);
    await page.getByTestId("run").click();
    await expect(page.getByRole("alert")).toContainText(/protected/);
    await page.locator("#pw").fill("secret");
    const out = await runAndSave(page);
    expect(out.bytes.toString()).toContain("@fileo/web");
  });

  test("générer un QR code et le relire", async ({ page }) => {
    await page.goto("/tools/qr-code-generator/");
    await expect(page.locator("canvas").first()).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PNG" }).click()]);
    const png = readFileSync((await dl.path())!);
    expect(magic(png, "\x89PNG")).toBe(true);

    await open(page, "qr-code-scanner");
    await page.getByTestId("file-input").first().setInputFiles({ name: "qr.png", mimeType: "image/png", buffer: png });
    await expect(page.getByText("https://fileo.alpinecode.tech")).toBeVisible({ timeout: 20_000 });
  });

  test("infos fichier : type réel malgré une mauvaise extension", async ({ page }) => {
    await open(page, "file-info");
    await page.getByTestId("file-input").first().setInputFiles({ name: "image.pdf", mimeType: "application/pdf", buffer: readFileSync(fx("logo.png")) });
    await expect(page.getByText("PNG · image/png")).toBeVisible();
    await expect(page.getByText("800 × 600 px")).toBeVisible();
    await expect(page.getByText(/does not match/)).toBeVisible();
  });
});

test.describe("Audio et vidéo (ffmpeg.wasm)", () => {
  test("WAV en MP3", async ({ page }) => {
    await open(page, "convert-audio");
    await pick(page, ["tone.wav"]);
    const out = await runAndSave(page);
    expect(out.name).toBe("tone.mp3");
    expect(magic(out.bytes, "ID3") || out.bytes[0] === 0xff).toBe(true);
  });

  test("vidéo en GIF", async ({ page }) => {
    await open(page, "video-to-gif");
    await pick(page, ["clip.mp4"]);
    await page.locator("#opt-duration").fill("1");
    const out = await runAndSave(page);
    expect(magic(out.bytes, "GIF8")).toBe(true);
  });
});

test.describe("Site", () => {
  test("accueil : dépôt d'un fichier puis outil proposé @mobile", async ({ page }) => {
    await page.goto("/fr/");
    await page.evaluate(() => localStorage.setItem("fileo.consent", "essential"));
    await page.reload();
    await page.getByTestId("home-input").setInputFiles(fx("sample.pdf"));
    await expect(page.getByText(/\.pdf/i).first()).toBeVisible();
    await page.getByRole("button", { name: /Compresser un PDF|Compress PDF/ }).first().click();
    await expect(page).toHaveURL(/\/fr\/tools\/compress-pdf\//);
    await expect(page.getByText("sample.pdf")).toBeVisible();
  });

  test("le header et le menu des langues tiennent dans l'écran d'un téléphone @mobile", async ({ page }) => {
    for (const path of ["/", "/fr/", "/de/", "/ar/", "/ru/"]) {
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 740 });
        await page.goto(path);
        const menu = page.locator("[data-lang-menu]");
        await menu.locator("summary").click();
        await expect(menu.locator("[data-lang]").first()).toBeVisible();
        const overflow = await page.evaluate(() => {
          const outside = [...document.querySelectorAll("header a, header summary")].filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && (r.left < 0 || r.right > document.documentElement.clientWidth);
          });
          return { page: document.documentElement.scrollWidth, outside: outside.length };
        });
        expect(overflow, `${path} à ${width}px`).toEqual({ page: width, outside: 0 });
      }
    }
  });

  test("arabe et ourdou s'affichent de droite à gauche", async ({ page }) => {
    await page.goto("/ar/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.goto("/ur/tools/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("les onglets du catalogue filtrent par catégorie", async ({ page }) => {
    await page.goto("/fr/tools/#video");
    await expect(page.locator("[data-tool]:visible")).toHaveCount(11);
    await page.locator('[data-tab="pdf"]').click();
    await expect(page.locator("[data-tool]:visible")).toHaveCount(19);
    await page.locator("[data-local]").click();
    await expect(page.locator("section#pdf [data-tool]:visible")).toHaveCount(17);
    await page.locator('[data-tab="all"]').click();
    await expect(page).toHaveURL(/\/fr\/tools\/$/);
  });

  test("les liens vers l'app mènent à la fiche Google Play", async ({ page }) => {
    await page.goto("/fr/android/");
    await expect(page.locator('main a[href*="play.google.com/store/apps/details?id=app.fileo.toolkit"]').first()).toHaveAttribute("href", /hl=fr/);
  });

  test("pages légales, tarifs et sitemap", async ({ page, request }) => {
    for (const p of ["/fr/legal/privacy/", "/legal/terms/", "/pricing/", "/fr/convert/heic-to-jpg/"]) {
      const r = await page.goto(p);
      expect(r?.status()).toBe(200);
    }
    expect((await request.get("/sitemap-index.xml")).status()).toBe(200);
  });
});
