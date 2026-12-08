import { b64url, b64urlDecode, hmacSha256, safeEqual } from "./ids";

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface SessionClaims {
  sub: string;
  kind: "guest" | "google";
  iat: number;
  exp: number;
}

const SESSION_TTL_SEC = 30 * 24 * 3600;

/** Jeton de session de l'API (HS256), valable 30 jours. */
export async function signSession(secret: string, sub: string, kind: SessionClaims["kind"], now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(enc.encode(JSON.stringify({ sub, kind, iat, exp: iat + SESSION_TTL_SEC } satisfies SessionClaims)));
  const sig = await hmacSha256(secret, `${header}.${payload}`);
  return `${header}.${payload}.${sig}`;
}

export async function verifySession(secret: string, token: string, now = Date.now()): Promise<SessionClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  const expected = await hmacSha256(secret, `${h}.${p}`);
  if (!safeEqual(expected, s)) return null;
  try {
    const header = JSON.parse(dec.decode(b64urlDecode(h)));
    if (header.alg !== "HS256") return null;
    const claims = JSON.parse(dec.decode(b64urlDecode(p))) as SessionClaims;
    if (typeof claims.exp !== "number" || claims.exp * 1000 < now) return null;
    if (claims.kind !== "guest" && claims.kind !== "google") return null;
    return claims;
  } catch {
    return null;
  }
}

/* ---------- Jetons d'identité Google (connexion « en un geste ») ---------- */

export interface GoogleIdClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  aud: string;
  iss: string;
  exp: number;
}

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

const GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs";
let jwksCache: { keys: Jwk[]; until: number } | null = null;

async function googleKeys(fetcher: typeof fetch): Promise<Jwk[]> {
  if (jwksCache && jwksCache.until > Date.now()) return jwksCache.keys;
  const res = await fetcher(GOOGLE_JWKS, { cf: { cacheTtl: 3600 } } as RequestInit);
  if (!res.ok) throw new Error(`JWKS Google indisponible (${res.status})`);
  const body = (await res.json()) as { keys: Jwk[] };
  jwksCache = { keys: body.keys, until: Date.now() + 3600_000 };
  return body.keys;
}

/**
 * Vérifie un jeton d'identité Google (signature RS256, émetteur, audience, expiration).
 * `audiences` : identifiants client OAuth autorisés (Android, web).
 */
export async function verifyGoogleIdToken(
  token: string,
  audiences: string[],
  opts: { now?: number; fetcher?: typeof fetch; keys?: Jwk[] } = {},
): Promise<GoogleIdClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  let header: { alg: string; kid: string };
  let claims: GoogleIdClaims;
  try {
    header = JSON.parse(dec.decode(b64urlDecode(h)));
    claims = JSON.parse(dec.decode(b64urlDecode(p)));
  } catch {
    return null;
  }
  if (header.alg !== "RS256") return null;
  const keys = opts.keys ?? (await googleKeys(opts.fetcher ?? fetch));
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(s), enc.encode(`${h}.${p}`));
  if (!ok) return null;
  const now = opts.now ?? Date.now();
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") return null;
  if (!audiences.includes(claims.aud)) return null;
  if (claims.exp * 1000 < now) return null;
  return claims;
}
