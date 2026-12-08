import { env, exports } from "cloudflare:workers";
import type { AppEnv } from "../src/env";

export const testEnv = env as unknown as AppEnv;

export async function call(path: string, init: RequestInit & { token?: string; json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  const res = await (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default.fetch(
    new Request(`https://api.fileo.test${path}`, {
      ...init,
      headers,
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    }),
  );
  return res;
}

export async function guest(): Promise<{ token: string; id: string }> {
  const res = await call("/v1/auth/guest", { method: "POST", json: { platform: "android" } });
  const body = (await res.json()) as { token: string; user: { id: string } };
  return { token: body.token, id: body.user.id };
}

export const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n" + " ".repeat(80));
export const RUNNER = { authorization: "Bearer test-runner-token" };
