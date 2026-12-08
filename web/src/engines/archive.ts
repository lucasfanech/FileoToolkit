/** Archives : création ZIP avec fflate, extraction ZIP, RAR, 7z, TAR, GZ (avec mot de passe) avec libarchive.js. */
import { zipFiles } from "./pdf";
import { ToolError, type OutFile, type Progress } from "./types";

export async function createZip(files: File[], level: string, onProgress?: Progress): Promise<Uint8Array> {
  const items: { name: string; bytes: Uint8Array }[] = [];
  for (let i = 0; i < files.length; i++) {
    items.push({ name: (files[i] as any).webkitRelativePath || files[i].name, bytes: new Uint8Array(await files[i].arrayBuffer()) });
    onProgress?.((i + 1) / files.length / 2);
  }
  const lv = level === "store" ? 0 : level === "max" ? 9 : 6;
  return zipFiles(items, lv as 0 | 6 | 9);
}

export interface Entry { path: string; size: number; file?: File }

async function lib() {
  const { Archive } = await import("libarchive.js");
  Archive.init({ workerUrl: "/vendor/libarchive/worker-bundle.js" });
  return Archive;
}

/** Ouvre une archive ; lève « archive_password » si un mot de passe est nécessaire. */
export async function extract(file: File, password: string, onProgress?: Progress): Promise<OutFile[]> {
  const Archive = await lib();
  const archive = await Archive.open(file);
  try {
    if (await archive.hasEncryptedData()) {
      if (!password) throw new ToolError("archive_password");
      await archive.usePassword(password);
    }
    const list = await archive.getFilesArray();
    const out: OutFile[] = [];
    let i = 0;
    for (const { file: f, path } of list) {
      i++;
      try {
        const ext = await (f as any).extract();
        out.push({ name: `${path}${ext.name}`, blob: ext });
      } catch (e) {
        if (password) throw new ToolError("wrongPassword");
        throw new ToolError("unprocessable_file");
      }
      onProgress?.(i / list.length, `${i}/${list.length}`);
    }
    if (!out.length && list.length) throw new ToolError("unprocessable_file");
    return out;
  } finally {
    await archive.close().catch(() => {});
  }
}
