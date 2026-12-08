import { DurableObject } from "cloudflare:workers";

export interface JobUpdate {
  jobId: string;
  status: "awaiting_upload" | "queued" | "running" | "done" | "failed" | "expired";
  progress: number;
  /** Position dans la file du VPS, affichée à l'utilisateur. */
  queuePosition?: number;
  errorCode?: string;
  at: number;
}

/**
 * Une instance par tâche : diffuse la progression en direct par WebSocket.
 * WebSocket « hibernable » : l'objet ne consomme rien entre deux messages.
 * Aucune donnée de fichier ici, seulement l'état de la tâche.
 */
export class JobProgress extends DurableObject {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    const last = await this.ctx.storage.get<JobUpdate>("last");
    if (last) server.send(JSON.stringify(last));
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Appelé par le Worker (RPC) à chaque changement d'état. */
  async publish(update: JobUpdate): Promise<void> {
    await this.ctx.storage.put("last", update);
    const msg = JSON.stringify(update);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
        if (update.status === "done" || update.status === "failed" || update.status === "expired") ws.close(1000, update.status);
      } catch {
        // client parti
      }
    }
    if (update.status === "done" || update.status === "failed" || update.status === "expired") {
      // Effacement de l'état une heure plus tard.
      await this.ctx.storage.setAlarm(Date.now() + 3600_000);
    }
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") ws.send("pong");
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {
      // déjà fermé
    }
  }
}
