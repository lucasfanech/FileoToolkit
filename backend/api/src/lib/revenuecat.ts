/**
 * Webhook RevenueCat : tient à jour les droits (Premium, à vie) dans D1.
 * L'app appelle Purchases.logIn(<id utilisateur Fileo>) : app_user_id = users.id.
 * Doc : https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields
 */

export interface RcEvent {
  id: string;
  type: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  product_id?: string;
  entitlement_ids?: string[] | null;
  entitlement_id?: string | null;
  expiration_at_ms?: number | null;
  event_timestamp_ms?: number;
  store?: string;
  environment?: string;
  transferred_from?: string[];
  transferred_to?: string[];
}

/** Événements qui donnent, prolongent ou retirent un droit. */
const GRANTING = new Set([
  "INITIAL_PURCHASE",
  "RENEWAL",
  "PRODUCT_CHANGE",
  "UNCANCELLATION",
  "NON_RENEWING_PURCHASE",
  "SUBSCRIPTION_EXTENDED",
  "TEMPORARY_ENTITLEMENT_GRANT",
  "CANCELLATION", // l'accès reste jusqu'à expiration_at_ms
  "BILLING_ISSUE", // délai de grâce éventuel déjà reflété dans expiration_at_ms
  "SUBSCRIPTION_PAUSED",
]);

export type RcAction =
  | { kind: "ignore"; reason: string }
  | { kind: "upsert"; userIds: string[]; entitlements: string[]; productId: string | null; store: string | null; expiresAt: number | null; eventTs: number }
  | { kind: "expire"; userIds: string[]; entitlements: string[]; at: number; eventTs: number }
  | { kind: "transfer"; from: string[]; to: string[] };

export function planAction(e: RcEvent): RcAction {
  if (e.type === "TEST") return { kind: "ignore", reason: "événement de test" };
  if (e.type === "TRANSFER") return { kind: "transfer", from: e.transferred_from ?? [], to: e.transferred_to ?? [] };

  const userIds = [...new Set([e.app_user_id, e.original_app_user_id, ...(e.aliases ?? [])].filter((x): x is string => !!x && !x.startsWith("$RCAnonymousID")))];
  const entitlements = e.entitlement_ids ?? (e.entitlement_id ? [e.entitlement_id] : []);
  const eventTs = e.event_timestamp_ms ?? Date.now();
  if (userIds.length === 0) return { kind: "ignore", reason: "utilisateur anonyme" };
  if (entitlements.length === 0) return { kind: "ignore", reason: "aucun droit concerné" };

  if (e.type === "EXPIRATION") {
    return { kind: "expire", userIds, entitlements, at: Math.min(e.expiration_at_ms ?? eventTs, eventTs), eventTs };
  }
  if (GRANTING.has(e.type)) {
    return {
      kind: "upsert",
      userIds,
      entitlements,
      productId: e.product_id ?? null,
      store: e.store ?? null,
      // null = achat unique sans fin (offre à vie)
      expiresAt: e.expiration_at_ms ?? null,
      eventTs,
    };
  }
  return { kind: "ignore", reason: `type non géré : ${e.type}` };
}

/** Applique l'action dans D1. Renvoie false si l'événement était déjà traité. */
export async function applyRevenueCatEvent(db: D1Database, e: RcEvent, now = Date.now()): Promise<boolean> {
  const fresh = await db
    .prepare(`INSERT INTO revenuecat_events (id, type, received_at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO NOTHING RETURNING id`)
    .bind(e.id, e.type, now)
    .first();
  if (!fresh) return false;

  const action = planAction(e);
  if (action.kind === "ignore") return true;

  if (action.kind === "transfer") {
    const from = action.from.filter(Boolean);
    const to = action.to.filter(Boolean);
    const target = await firstExistingUser(db, to);
    if (!target || from.length === 0) return true;
    const shifted = from.map((_, i) => `?${i + 2}`).join(",");
    const plain = from.map((_, i) => `?${i + 1}`).join(",");
    await db.batch([
      db.prepare(`INSERT OR REPLACE INTO entitlements (user_id, entitlement_id, product_id, store, expires_at, event_ts, updated_at)
                  SELECT ?1, entitlement_id, product_id, store, expires_at, event_ts, updated_at FROM entitlements WHERE user_id IN (${shifted})`).bind(target, ...from),
      db.prepare(`DELETE FROM entitlements WHERE user_id IN (${plain}) AND user_id <> ?${from.length + 1}`).bind(...from, target),
    ]);
    return true;
  }

  const userId = await firstExistingUser(db, action.userIds);
  if (!userId) return true; // compte supprimé ou inconnu : rien à stocker

  const stmts = action.entitlements.map((ent) =>
    action.kind === "upsert"
      ? db
          .prepare(
            `INSERT INTO entitlements (user_id, entitlement_id, product_id, store, expires_at, event_ts, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT (user_id, entitlement_id) DO UPDATE SET
               product_id = excluded.product_id, store = excluded.store, expires_at = excluded.expires_at,
               event_ts = excluded.event_ts, updated_at = excluded.updated_at
             WHERE excluded.event_ts >= entitlements.event_ts`,
          )
          .bind(userId, ent, action.productId, action.store, action.expiresAt, action.eventTs, now)
      : db
          .prepare(
            `UPDATE entitlements SET expires_at = ?3, event_ts = ?4, updated_at = ?5
             WHERE user_id = ?1 AND entitlement_id = ?2 AND event_ts <= ?4`,
          )
          .bind(userId, ent, action.at, action.eventTs, now),
  );
  await db.batch(stmts);
  return true;
}

async function firstExistingUser(db: D1Database, ids: string[]): Promise<string | null> {
  for (const id of ids) {
    const row = await db.prepare(`SELECT id FROM users WHERE id = ?1`).bind(id).first<{ id: string }>();
    if (row) return row.id;
  }
  return null;
}
