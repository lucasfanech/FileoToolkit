import { b64Decode, b64urlDecode } from "./ids";

/**
 * Vérification côté serveur (SSV) des récompenses AdMob.
 * Doc : https://developers.google.com/admob/android/ssv
 * AdMob appelle notre URL après chaque vidéo récompensée vue jusqu'au bout.
 * Le contenu signé est la chaîne de requête brute, jusqu'à « &signature= » exclu.
 */

export const ADMOB_KEYS_URL = "https://gstatic.com/admob/reward/verifier-keys.json";

export interface AdmobKey {
  keyId: number;
  base64: string;
}

export interface AdmobReward {
  adUnit: string;
  userId: string;
  customData: string | null;
  transactionId: string;
  timestamp: number;
  rewardItem: string;
  rewardAmount: number;
}

let keyCache: { keys: AdmobKey[]; until: number } | null = null;

export async function fetchAdmobKeys(fetcher: typeof fetch = fetch): Promise<AdmobKey[]> {
  if (keyCache && keyCache.until > Date.now()) return keyCache.keys;
  const res = await fetcher(ADMOB_KEYS_URL);
  if (!res.ok) throw new Error(`clés AdMob indisponibles (${res.status})`);
  const body = (await res.json()) as { keys: AdmobKey[] };
  // Google demande de ne pas garder les clés plus de 24 h ; on les garde 6 h.
  keyCache = { keys: body.keys, until: Date.now() + 6 * 3600_000 };
  return body.keys;
}

/** Convertit une signature ECDSA DER en format brut r||s (64 octets) attendu par WebCrypto. */
export function derToRaw(der: Uint8Array): Uint8Array {
  let i = 0;
  if (der[i++] !== 0x30) throw new Error("DER invalide");
  let len = der[i++]!;
  if (len & 0x80) i += len & 0x7f;
  const readInt = () => {
    if (der[i++] !== 0x02) throw new Error("DER invalide");
    const l = der[i++]!;
    let v = der.subarray(i, i + l);
    i += l;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) throw new Error("DER invalide");
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

/**
 * Vérifie la signature et renvoie la récompense, ou null si elle est invalide.
 * `rawQuery` : la chaîne de requête telle que reçue, sans le « ? ».
 */
export async function verifyAdmobCallback(rawQuery: string, keys: AdmobKey[]): Promise<AdmobReward | null> {
  const sigIdx = rawQuery.indexOf("&signature=");
  if (sigIdx < 0) return null;
  const signed = rawQuery.slice(0, sigIdx);
  const params = new URLSearchParams(rawQuery);
  const signature = params.get("signature");
  const keyId = Number(params.get("key_id"));
  if (!signature || !Number.isFinite(keyId)) return null;
  const key = keys.find((k) => k.keyId === keyId);
  if (!key) return null;

  let ok = false;
  try {
    const pub = await crypto.subtle.importKey("spki", b64Decode(key.base64), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pub,
      derToRaw(b64urlDecode(signature)),
      new TextEncoder().encode(signed),
    );
  } catch {
    return null;
  }
  if (!ok) return null;

  // Signature valide sans user_id : rappel de test de la console AdMob. On le renvoie avec un id vide
  // pour répondre 200 sans rien accorder (sinon la console refuse l'URL).
  const userId = params.get("user_id") ?? "";
  const transactionId = params.get("transaction_id");
  if (!transactionId) return null;
  return {
    adUnit: params.get("ad_unit") ?? "",
    userId,
    customData: params.get("custom_data"),
    transactionId,
    timestamp: Number(params.get("timestamp") ?? 0),
    rewardItem: params.get("reward_item") ?? "",
    rewardAmount: Number(params.get("reward_amount") ?? 0),
  };
}
