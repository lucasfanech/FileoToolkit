/** Client de l'API Fileo (docs/API.md) et session du navigateur. */
import { CONFIG } from "./config";
import { ToolError } from "../engines/types";

export type Plan = "guest" | "free" | "premium" | "lifetime";
export interface Me {
  id: string; kind: "guest" | "google"; email: string | null; plan: Plan; ads: boolean;
  quotas: { serverJobs: { used: number; limit: number }; ai: { used: number; limit: number; unlockWithReward?: boolean }; rewardCredits: number };
}
export interface JobView {
  id: string; status: "awaiting_upload" | "queued" | "running" | "done" | "failed" | "expired";
  progress?: number; error?: string; queuePosition?: number; watchUrl?: string;
  download?: { url: string; mime: string; size: number; expiresAt: number };
}

const TOKEN = "fileo.token";
const listeners = new Set<(me: Me | null) => void>();
let cachedMe: Me | null = null;

export const session = {
  get token(): string | null { try { return localStorage.getItem(TOKEN); } catch { return null; } },
  set token(v: string | null) { try { v ? localStorage.setItem(TOKEN, v) : localStorage.removeItem(TOKEN); } catch {} },
  get me() { return cachedMe; },
  subscribe(fn: (me: Me | null) => void) { listeners.add(fn); return () => listeners.delete(fn); },
};
/** Retient si le compte est sans pub (Premium) : le chargeur AdSense de la mise en page le lit avant tout appel réseau. */
export const NO_ADS_KEY = "fileo.noAds";
function emit(me: Me | null) {
  cachedMe = me;
  try { me && !me.ads ? localStorage.setItem(NO_ADS_KEY, "1") : localStorage.removeItem(NO_ADS_KEY); } catch {}
  listeners.forEach((f) => f(me));
}

export class ApiError extends ToolError {
  constructor(code: string, public status: number, params?: Record<string, string | number>) { super(code, params); }
}

async function call<T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  if (init.auth !== false && session.token) headers.set("authorization", `Bearer ${session.token}`);
  let res: Response;
  try {
    res = await fetch(`${CONFIG.apiUrl}${path}`, { ...init, headers });
  } catch {
    throw new ApiError("network", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = body?.error?.code ?? "generic";
    if (res.status === 401 && init.auth !== false) { session.token = null; emit(null); }
    throw new ApiError(code, res.status, body?.error?.details && typeof body.error.details === "object" ? body.error.details : undefined);
  }
  return body as T;
}

export async function fetchMe(): Promise<Me | null> {
  if (!session.token) { emit(null); return null; }
  try {
    const me = await call<Me>("/v1/me");
    emit(me);
    return me;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

export const rewardStart = () => call<{ ticket: string; minSeconds: number; left: number }>("/v1/rewards/web/start", { method: "POST" });
export const rewardClaim = (ticket: string) => call<{ granted: number; left: number }>("/v1/rewards/web/claim", { method: "POST", body: JSON.stringify({ ticket }) });

export async function signInGuest(turnstileToken: string): Promise<Me | null> {
  const r = await call<{ token: string }>("/v1/auth/guest", { method: "POST", auth: false, body: JSON.stringify({ platform: "web", turnstileToken }) });
  session.token = r.token;
  return fetchMe();
}

export async function signInGoogle(idToken: string): Promise<Me | null> {
  const r = await call<{ token: string }>("/v1/auth/google", { method: "POST", auth: false, body: JSON.stringify({ idToken, guestToken: session.token ?? undefined }) });
  session.token = r.token;
  return fetchMe();
}

/** Échange un jeton Firebase (e-mail confirmé) contre une session Fileo. */
export async function signInFirebase(idToken: string): Promise<Me | null> {
  const r = await call<{ token: string }>("/v1/auth/firebase", { method: "POST", auth: false, body: JSON.stringify({ idToken, guestToken: session.token ?? undefined }) });
  session.token = r.token;
  return fetchMe();
}

export function signOut() { session.token = null; emit(null); }

export async function deleteAccount() {
  await call<void>("/v1/me", { method: "DELETE" });
  signOut();
}

// ---------- Tâches serveur ----------

export async function runServerJob(
  tool: string, file: File, mime: string, options: Record<string, unknown>,
  onUpdate: (v: { phase: "upload" | "queued" | "running"; progress: number; queuePosition?: number }) => void,
  signal?: AbortSignal,
): Promise<{ job: JobView; blob: Blob }> {
  const created = await call<{ id: string; upload: { url: string; headers: Record<string, string> } }>("/v1/jobs", {
    method: "POST", body: JSON.stringify({ tool, options, input: { mime, size: file.size } }), signal,
  });
  await upload(created.upload.url, created.upload.headers, file, (p) => onUpdate({ phase: "upload", progress: p }), signal);
  let job = await call<JobView>(`/v1/jobs/${created.id}/start`, { method: "POST", signal });
  job = await waitJob(job, onUpdate, signal);
  if (job.status !== "done" || !job.download) throw new ApiError(job.error ?? "engine_error", 500);
  const res = await fetch(job.download.url, { signal });
  if (!res.ok) throw new ApiError("generic", res.status);
  return { job, blob: await res.blob() };
}

// ---------- Outils IA (Workers AI) : texte ou son préparé dans le navigateur, rien n'est stocké ----------

export interface AiResult { text: string; srt?: string; language?: string; duration?: number; transcript?: string; csv?: string }

export function runAi(tool: string, payload: { options?: Record<string, unknown>; text?: string; audio?: string }, signal?: AbortSignal): Promise<AiResult> {
  return call<AiResult>("/v1/ai/run", { method: "POST", body: JSON.stringify({ tool, ...payload }), signal });
}

export function deleteJob(id: string) {
  return call<void>(`/v1/jobs/${id}`, { method: "DELETE" });
}

function upload(url: string, headers: Record<string, string>, file: File, onProgress: (p: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new ApiError("generic", xhr.status)));
    xhr.onerror = () => reject(new ApiError("network", 0));
    signal?.addEventListener("abort", () => { xhr.abort(); reject(new DOMException("aborted", "AbortError")); });
    xhr.send(file);
  });
}

async function waitJob(job: JobView, onUpdate: (v: { phase: "queued" | "running"; progress: number; queuePosition?: number }) => void, signal?: AbortSignal): Promise<JobView> {
  const final = (s: string) => s === "done" || s === "failed" || s === "expired";
  if (final(job.status)) return job;
  // WebSocket quand c'est possible, sondage toutes les 2 s en secours.
  if (job.watchUrl && typeof WebSocket !== "undefined") {
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(job.watchUrl!.replace(/^http/, "ws"));
      const stop = () => { try { ws.close(); } catch {} resolve(); };
      const timer = setTimeout(stop, 20 * 60 * 1000);
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data);
          onUpdate({ phase: m.status === "queued" ? "queued" : "running", progress: m.progress ?? 0, queuePosition: m.queuePosition });
          if (final(m.status)) { clearTimeout(timer); stop(); }
        } catch {}
      };
      ws.onerror = () => { clearTimeout(timer); stop(); };
      ws.onclose = () => { clearTimeout(timer); resolve(); };
      signal?.addEventListener("abort", () => { clearTimeout(timer); stop(); });
    });
  }
  for (;;) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const j = await call<JobView>(`/v1/jobs/${job.id}`, { signal });
    if (final(j.status)) return j;
    onUpdate({ phase: j.status === "queued" ? "queued" : "running", progress: j.progress ?? 0, queuePosition: j.queuePosition });
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// ---------- Turnstile et Google ----------

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src; s.async = true; s.onload = () => resolve(); s.onerror = () => reject(new ApiError("network", 0));
    document.head.appendChild(s);
  });
}

/** Jeton Turnstile (invisible la plupart du temps) pour créer une session invitée. */
export async function turnstileToken(container: HTMLElement): Promise<string> {
  await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
  const ts = (window as any).turnstile;
  return new Promise((resolve, reject) => {
    ts.render(container, {
      sitekey: CONFIG.turnstileSiteKey,
      callback: (t: string) => resolve(t),
      "error-callback": () => reject(new ApiError("generic", 0)),
      appearance: "interaction-only",
    });
  });
}

/** Bouton « Se connecter avec Google » (Google Identity Services). */
export async function renderGoogleButton(container: HTMLElement, locale: string, onToken: (idToken: string) => void) {
  if (!CONFIG.googleClientId) return false;
  await loadScript("https://accounts.google.com/gsi/client");
  const g = (window as any).google.accounts.id;
  g.initialize({ client_id: CONFIG.googleClientId, callback: (r: { credential: string }) => onToken(r.credential), ux_mode: "popup" });
  g.renderButton(container, { theme: "filled_blue", size: "large", shape: "pill", text: "continue_with", locale, width: 300 });
  return true;
}
