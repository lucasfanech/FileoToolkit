import type { Config } from "./config.js";

export interface Claim {
  jobId: string;
  toolId: string;
  engine: string;
  options: Record<string, string | number | boolean>;
  timeoutSec: number;
  input: { url: string; mime: string; size: number; ext: string };
  output: { url: string; key: string; mime: string; ext: string };
}

export class NotClaimable extends Error {}

async function call(c: Config, path: string, body: unknown = {}) {
  return fetch(`${c.apiUrl}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${c.runnerToken}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function claim(c: Config, jobId: string): Promise<Claim> {
  const res = await call(c, `/internal/jobs/${encodeURIComponent(jobId)}/claim`);
  if (res.status === 409 || res.status === 404) throw new NotClaimable(`${jobId} : ${res.status}`);
  if (!res.ok) throw new Error(`claim ${jobId} : ${res.status}`);
  return (await res.json()) as Claim;
}

export async function progress(c: Config, jobId: string, value: number) {
  await call(c, `/internal/jobs/${encodeURIComponent(jobId)}/progress`, { progress: value }).catch(() => undefined);
}

export async function complete(c: Config, jobId: string, outputKey: string, outputMime: string) {
  const res = await call(c, `/internal/jobs/${encodeURIComponent(jobId)}/complete`, { outputKey, outputMime });
  if (!res.ok) throw new Error(`complete ${jobId} : ${res.status}`);
}

export async function fail(c: Config, jobId: string, errorCode: string, refundable: boolean) {
  await call(c, `/internal/jobs/${encodeURIComponent(jobId)}/fail`, { errorCode, refundable }).catch(() => undefined);
}
