/**
 * Connexion e-mail et mot de passe avec Firebase Auth, par son API REST (pas de SDK à charger).
 * Firebase garde les mots de passe et envoie les e-mails (confirmation d'adresse, mot de passe oublié) ;
 * l'API Fileo échange ensuite le jeton Firebase contre sa propre session.
 */
import { CONFIG } from "./config";

const BASE = "https://identitytoolkit.googleapis.com/v1/accounts:";

export class FirebaseError extends Error {
  constructor(public code: string) { super(code); }
}

/** Codes Firebase vers nos clés d'erreur (errors.*). */
function mapError(message: string): string {
  const m = message.split(" ")[0] ?? "";
  if (m === "EMAIL_EXISTS") return "auth_email_exists";
  if (m.startsWith("WEAK_PASSWORD")) return "auth_weak_password";
  if (m === "INVALID_EMAIL" || m === "MISSING_EMAIL") return "auth_invalid_email";
  if (m === "TOO_MANY_ATTEMPTS_TRY_LATER") return "rate_limited";
  if (["INVALID_LOGIN_CREDENTIALS", "INVALID_PASSWORD", "EMAIL_NOT_FOUND", "USER_DISABLED", "MISSING_PASSWORD"].includes(m)) return "auth_invalid";
  return "generic";
}

async function post<T>(method: string, body: object, lang: string): Promise<T> {
  if (!CONFIG.firebaseApiKey) throw new FirebaseError("generic");
  let res: Response;
  try {
    res = await fetch(`${BASE}${method}?key=${CONFIG.firebaseApiKey}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-firebase-locale": lang },
      body: JSON.stringify(body),
    });
  } catch {
    throw new FirebaseError("network");
  }
  const j = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new FirebaseError(mapError(j?.error?.message ?? ""));
  return j as T;
}

export const emailAuthAvailable = () => !!CONFIG.firebaseApiKey;

/** Crée le compte puis envoie le lien de confirmation. Renvoie le jeton Firebase. */
export async function emailSignUp(email: string, password: string, lang: string): Promise<string> {
  const r = await post<{ idToken: string }>("signUp", { email, password, returnSecureToken: true }, lang);
  await sendVerification(r.idToken, lang);
  return r.idToken;
}

export async function emailSignIn(email: string, password: string, lang: string): Promise<string> {
  const r = await post<{ idToken: string }>("signInWithPassword", { email, password, returnSecureToken: true }, lang);
  return r.idToken;
}

export async function sendVerification(idToken: string, lang: string): Promise<void> {
  await post("sendOobCode", { requestType: "VERIFY_EMAIL", idToken }, lang);
}

export async function sendPasswordReset(email: string, lang: string): Promise<void> {
  await post("sendOobCode", { requestType: "PASSWORD_RESET", email }, lang);
}
