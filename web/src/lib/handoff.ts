/** Passe des fichiers d'une page à l'autre (accueil → outil, résultat → outil suivant) sans serveur : IndexedDB. */
const DB = "fileo", STORE = "handoff";

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function putHandoff(files: File[]): Promise<void> {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(files.map((f) => ({ name: f.name, type: f.type, blob: f as Blob })), "files");
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function takeHandoff(): Promise<File[]> {
  try {
    const db = await open();
    return await new Promise<File[]>((res) => {
      const tx = db.transaction(STORE, "readwrite");
      const st = tx.objectStore(STORE);
      const g = st.get("files");
      g.onsuccess = () => {
        st.delete("files");
        const v = (g.result ?? []) as { name: string; type: string; blob: Blob }[];
        res(v.map((x) => new File([x.blob], x.name, { type: x.type })));
      };
      g.onerror = () => res([]);
    });
  } catch {
    return [];
  }
}
