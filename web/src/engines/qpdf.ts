/** Chiffrement AES-256 et retrait de mot de passe : qpdf compilé en WebAssembly (Apache 2.0). */
import { ToolError } from "./types";

async function run(input: Uint8Array, args: (inp: string, out: string) => string[]): Promise<Uint8Array> {
  const createModule = (await import("@neslinesli93/qpdf-wasm")).default as any;
  const errors: string[] = [];
  const qpdf = await createModule({
    locateFile: () => "/vendor/qpdf/qpdf.wasm",
    noInitialRun: true,
    print: () => {},
    printErr: (s: string) => errors.push(s),
  });
  qpdf.FS.writeFile("/in.pdf", input);
  let code: number;
  try {
    code = qpdf.callMain(args("/in.pdf", "/out.pdf"));
  } catch (e: any) {
    code = typeof e?.status === "number" ? e.status : 2;
  }
  // qpdf : 0 = succès, 3 = succès avec avertissements.
  if (code !== 0 && code !== 3) {
    const msg = errors.join(" ");
    if (/invalid password/i.test(msg)) throw new ToolError("wrongPassword");
    throw new ToolError("unprocessable_file");
  }
  return qpdf.FS.readFile("/out.pdf") as Uint8Array;
}

export function protect(input: Uint8Array, password: string): Promise<Uint8Array> {
  return run(input, (i, o) => ["--encrypt", password, password, "256", "--", i, o]);
}

/** Fige champs et annotations dans la page : le PDF s'affiche pareil, mais ne se modifie plus. */
export function flatten(input: Uint8Array): Promise<Uint8Array> {
  return run(input, (i, o) => ["--generate-appearances", "--flatten-annotations=all", "--object-streams=generate", i, o]);
}

/** Réécriture complète : les objets devenus inutiles (anciennes versions, métadonnées) disparaissent. */
export function rewrite(input: Uint8Array): Promise<Uint8Array> {
  return run(input, (i, o) => ["--object-streams=generate", i, o]);
}

export async function unlock(input: Uint8Array, password: string): Promise<Uint8Array> {
  try {
    return await run(input, (i, o) => [`--password=${password}`, "--decrypt", i, o]);
  } catch (e) {
    // Un PDF chiffré qui refuse de s'ouvrir : presque toujours un mauvais mot de passe.
    if (e instanceof ToolError && e.code === "unprocessable_file" && new TextDecoder("latin1").decode(input).includes("/Encrypt")) throw new ToolError("wrongPassword");
    throw e;
  }
}
