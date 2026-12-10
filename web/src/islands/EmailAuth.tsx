import { useState } from "preact/hooks";
import { ApiError, signInFirebase } from "../lib/api";
import { emailSignIn, emailSignUp, FirebaseError, sendPasswordReset, sendVerification } from "../lib/firebase";
import { langInfo, type LangCode, type T } from "../lib/i18n";

type Mode = "signin" | "signup" | "reset";

/**
 * Connexion e-mail et mot de passe (Firebase Auth). L'adresse doit être confirmée par le lien reçu
 * avant la première connexion : pas de compte actif avec une fausse adresse.
 */
export function EmailAuth({ t, lang, onDone }: { t: T; lang: LangCode; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const locale = langInfo(lang).bcp47;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null); setInfo(null);
    try { await fn(); } catch (e: any) {
      const code = e instanceof FirebaseError || e instanceof ApiError ? e.code : "generic";
      setErr(code);
    } finally { setBusy(false); }
  };

  const submit = (e: Event) => {
    e.preventDefault();
    const mail = email.trim();
    if (mode === "reset") return run(async () => { await sendPasswordReset(mail, locale); setInfo(t("auth.resetSent", { email: mail })); });
    if (mode === "signup") {
      return run(async () => {
        const tok = await emailSignUp(mail, password, locale);
        setPendingToken(tok);
        setInfo(t("auth.verifySent", { email: mail }));
        setMode("signin");
      });
    }
    return run(async () => {
      const tok = await emailSignIn(mail, password, locale);
      try {
        await signInFirebase(tok);
        onDone();
      } catch (e) {
        if (e instanceof ApiError && e.code === "email_not_verified") setPendingToken(tok);
        throw e;
      }
    });
  };

  const field = "w-full rounded-2xl border border-outline bg-surface px-4 py-3 text-body-md";
  return (
    <form class="space-y-3 text-start" onSubmit={submit}>
      <label class="block">
        <span class="text-label-md text-muted">{t("auth.email")}</span>
        <input class={field} type="email" autocomplete="email" required value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
      </label>
      {mode !== "reset" && (
        <label class="block">
          <span class="text-label-md text-muted">{t("auth.password")}</span>
          <input class={field} type="password" minLength={8} required autocomplete={mode === "signup" ? "new-password" : "current-password"} value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
          {mode === "signup" && <span class="text-label-sm text-muted">{t("auth.passwordHint")}</span>}
        </label>
      )}
      <button type="submit" class="btn-primary w-full" disabled={busy}>
        {t(mode === "signup" ? "auth.signUp" : mode === "reset" ? "auth.sendReset" : "auth.signIn")}
      </button>
      {err && <p role="alert" class="text-label-md text-danger-ink">{t(`errors.${err}`)}</p>}
      {info && <p role="status" class="text-label-md text-local-ink">{info}</p>}
      {err === "email_not_verified" && pendingToken && (
        <button type="button" class="btn-ghost w-full" disabled={busy} onClick={() => run(async () => { await sendVerification(pendingToken, locale); setInfo(t("auth.verifySent", { email: email.trim() })); })}>
          {t("auth.resend")}
        </button>
      )}
      <div class="flex flex-wrap justify-between gap-2 text-label-md">
        {mode === "signin" ? (
          <>
            <button type="button" class="underline" onClick={() => { setMode("signup"); setErr(null); setInfo(null); }}>{t("auth.noAccount")}</button>
            <button type="button" class="underline" onClick={() => { setMode("reset"); setErr(null); setInfo(null); }}>{t("auth.forgot")}</button>
          </>
        ) : (
          <button type="button" class="underline" onClick={() => { setMode("signin"); setErr(null); setInfo(null); }}>{t("auth.haveAccount")}</button>
        )}
      </div>
    </form>
  );
}
