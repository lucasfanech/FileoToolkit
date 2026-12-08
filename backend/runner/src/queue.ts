import type { Config } from "./config.js";

/**
 * Client « HTTP pull » de Cloudflare Queues.
 * Doc : https://developers.cloudflare.com/queues/configuration/pull-consumers/
 */
export interface PulledMessage {
  lease_id: string;
  id: string;
  attempts: number;
  body: string;
}

const api = (c: Config, path: string) => `https://api.cloudflare.com/client/v4/accounts/${c.cfAccountId}/queues/${c.cfQueueId}/messages/${path}`;

async function post<T>(c: Config, path: string, body: unknown): Promise<T> {
  const res = await fetch(api(c, path), {
    method: "POST",
    headers: { authorization: `Bearer ${c.cfApiToken}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { success: boolean; result: T; errors?: unknown };
  if (!res.ok || !json.success) throw new Error(`Queues ${path} : ${res.status} ${JSON.stringify(json.errors)}`);
  return json.result;
}

/**
 * Un seul message à la fois : le KVM 1 n'a qu'un vCPU.
 * Le délai de visibilité couvre la tâche la plus longue (15 min) avec de la marge.
 */
export async function pull(c: Config, visibilityTimeoutMs = 20 * 60_000): Promise<PulledMessage[]> {
  const r = await post<{ messages: PulledMessage[] }>(c, "pull", { batch_size: 1, visibility_timeout_ms: visibilityTimeoutMs });
  return r.messages ?? [];
}

export async function ack(c: Config, leaseIds: string[], retries: { lease_id: string; delay_seconds?: number }[] = []) {
  await post(c, "ack", { acks: leaseIds.map((lease_id) => ({ lease_id })), retries });
}

/** Le corps arrive en JSON (envoyé par le Worker), parfois encodé en base64 selon le content_type. */
export function decodeBody(m: PulledMessage): { jobId: string } | null {
  for (const candidate of [m.body, safeB64(m.body)]) {
    try {
      const v = JSON.parse(candidate ?? "");
      if (v && typeof v.jobId === "string") return v;
    } catch {
      // essai suivant
    }
  }
  return null;
}

function safeB64(s: string): string | undefined {
  try {
    return Buffer.from(s, "base64").toString("utf8");
  } catch {
    return undefined;
  }
}
