function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`variable d'environnement manquante : ${name}`);
  return v;
}

export interface Config {
  /** URL publique de l'API (Worker), ex. https://fileo-api.alpinecode.tech */
  apiUrl: string;
  runnerToken: string;
  /** Lecture de la file en mode « HTTP pull » : jeton API Cloudflare limité à Queues. */
  cfAccountId: string;
  cfQueueId: string;
  cfApiToken: string;
  /** Dossier de travail, monté au même chemin dans ce conteneur et sur l'hôte. */
  workDir: string;
  engineImage: string;
  engineMemory: string;
  engineCpus: string;
  pollIdleMs: number;
}

export function loadConfig(): Config {
  return {
    apiUrl: need("FILEO_API_URL").replace(/\/$/, ""),
    runnerToken: need("RUNNER_TOKEN"),
    cfAccountId: need("CF_ACCOUNT_ID"),
    cfQueueId: need("CF_QUEUE_ID"),
    cfApiToken: need("CF_QUEUES_API_TOKEN"),
    workDir: process.env.WORK_DIR ?? "/srv/fileo/work",
    engineImage: process.env.ENGINE_IMAGE ?? "fileo-engines:latest",
    engineMemory: process.env.ENGINE_MEMORY ?? "3g",
    engineCpus: process.env.ENGINE_CPUS ?? "1",
    pollIdleMs: Number(process.env.POLL_IDLE_MS ?? 2000),
  };
}
