import { describe, expect, it } from "vitest";
import { derToRaw, verifyAdmobCallback } from "../src/lib/admob";
import { b64url } from "../src/lib/ids";
import { signSession, verifyFirebaseIdToken, verifyGoogleIdToken, verifySession } from "../src/lib/jwt";
import { planAction } from "../src/lib/revenuecat";
import { matchesAccepted, sniff } from "../src/lib/filetype";

const enc = new TextEncoder();

/** Encode une signature brute r||s en DER, comme le fait AdMob. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    let v = b.subarray(i);
    if (v[0]! & 0x80) v = Uint8Array.from([0, ...v]);
    return Uint8Array.from([0x02, v.length, ...v]);
  };
  const r = int(raw.subarray(0, 32));
  const s = int(raw.subarray(32));
  return Uint8Array.from([0x30, r.length + s.length, ...r, ...s]);
}

describe("AdMob SSV", () => {
  it("accepte une récompense correctement signée et refuse une requête altérée", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const spki = new Uint8Array((await crypto.subtle.exportKey("spki", kp.publicKey)) as ArrayBuffer);
    const keys = [{ keyId: 42, base64: btoa(String.fromCharCode(...spki)) }];

    const signed = "ad_network=5450213213286189855&ad_unit=1234567890&reward_amount=1&reward_item=credit&timestamp=1700000000000&transaction_id=abc123&user_id=user_1";
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, enc.encode(signed)));
    const der = rawToDer(raw);
    expect(derToRaw(der)).toEqual(raw);

    const query = `${signed}&signature=${b64url(der)}&key_id=42`;
    const reward = await verifyAdmobCallback(query, keys);
    expect(reward).toMatchObject({ userId: "user_1", transactionId: "abc123", adUnit: "1234567890" });

    expect(await verifyAdmobCallback(query.replace("user_1", "user_2"), keys)).toBeNull();
    expect(await verifyAdmobCallback(query.replace("key_id=42", "key_id=7"), keys)).toBeNull();
  });
});

describe("sessions", () => {
  it("signe et vérifie, refuse une signature modifiée ou un jeton expiré", async () => {
    const t = await signSession("s3cret", "u1", "google", 1_000_000);
    expect(await verifySession("s3cret", t, 1_000_000)).toMatchObject({ sub: "u1", kind: "google" });
    expect(await verifySession("autre", t, 1_000_000)).toBeNull();
    expect(await verifySession("s3cret", t, 1_000_000 + 31 * 86400_000)).toBeNull();
  });
});

describe("jeton Google", () => {
  it("vérifie signature, audience et émetteur", async () => {
    const kp = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
    const keys = [{ kid: "k1", kty: "RSA", n: jwk.n!, e: jwk.e! }];
    const make = async (claims: object) => {
      const h = b64url(enc.encode(JSON.stringify({ alg: "RS256", kid: "k1" })));
      const p = b64url(enc.encode(JSON.stringify(claims)));
      const s = b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, enc.encode(`${h}.${p}`)));
      return `${h}.${p}.${s}`;
    };
    const now = 1_700_000_000_000;
    const ok = { sub: "g1", email: "a@b.c", aud: "web-client", iss: "https://accounts.google.com", exp: now / 1000 + 60 };
    expect(await verifyGoogleIdToken(await make(ok), ["web-client"], { now, keys })).toMatchObject({ sub: "g1" });
    expect(await verifyGoogleIdToken(await make({ ...ok, aud: "other" }), ["web-client"], { now, keys })).toBeNull();
    expect(await verifyGoogleIdToken(await make({ ...ok, iss: "evil" }), ["web-client"], { now, keys })).toBeNull();
    expect(await verifyGoogleIdToken(await make({ ...ok, exp: now / 1000 - 1 }), ["web-client"], { now, keys })).toBeNull();

    // Firebase Auth : émetteur et audience propres au projet.
    const fb = { sub: "uid1", email: "a@b.c", email_verified: true, aud: "fileo-toolkit", iss: "https://securetoken.google.com/fileo-toolkit", exp: now / 1000 + 60 };
    expect(await verifyFirebaseIdToken(await make(fb), "fileo-toolkit", { now, keys })).toMatchObject({ sub: "uid1", email_verified: true });
    expect(await verifyFirebaseIdToken(await make({ ...fb, aud: "autre" }), "fileo-toolkit", { now, keys })).toBeNull();
    expect(await verifyFirebaseIdToken(await make({ ...fb, iss: "https://securetoken.google.com/autre" }), "fileo-toolkit", { now, keys })).toBeNull();
    expect(await verifyFirebaseIdToken(await make(fb), "", { now, keys })).toBeNull();
  });
});

describe("RevenueCat", () => {
  it("ignore les identifiants anonymes et les tests", () => {
    expect(planAction({ id: "1", type: "TEST" }).kind).toBe("ignore");
    expect(planAction({ id: "1", type: "INITIAL_PURCHASE", app_user_id: "$RCAnonymousID:x", entitlement_ids: ["premium"] }).kind).toBe("ignore");
  });
  it("garde l'accès jusqu'à l'échéance en cas de résiliation", () => {
    const a = planAction({ id: "1", type: "CANCELLATION", app_user_id: "u", entitlement_ids: ["premium"], expiration_at_ms: 99 });
    expect(a).toMatchObject({ kind: "upsert", expiresAt: 99 });
  });
});

describe("type réel des fichiers", () => {
  it("reconnaît les signatures courantes", () => {
    const b = (s: string) => enc.encode(s.padEnd(68, "\0"));
    expect(sniff(b("%PDF-1.4"))).toBe("pdf");
    expect(sniff(Uint8Array.from([0x50, 0x4b, 3, 4, ...new Uint8Array(64)]))).toBe("zip");
    expect(sniff(b("\0\0\0\x20ftypisom"))).toBe("isobmff");
    expect(sniff(b("MZ\x90"))).toBe("unknown");
    expect(matchesAccepted("zip", ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"])).toBe(true);
    expect(matchesAccepted("pdf", ["image/png"])).toBe(false);
  });
});
