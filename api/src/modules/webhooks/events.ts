import { randomUUID } from 'node:crypto';
import type { Db } from '../../db/pool.js';
import type { JobQueue } from '../../lib/queue.js';

/** Événements auxquels un système externe peut s'abonner. */
export const EVENT_TYPES = [
  'fuel_transaction.created',
  'fuel_transactions.imported',
  'incident.created',
  'incident.triaged',
  'vehicle.maintenance_due',
  'anomalies.detected',
] as const;
export type EventType = (typeof EVENT_TYPES)[number] | 'ping';

export interface EventEnvelope {
  id: string;
  type: EventType;
  createdAt: string;
  data: Record<string, unknown>;
}

/**
 * Crée une livraison par abonnement actif concerné, puis met chaque envoi en file.
 * À appeler APRÈS le commit de la transaction métier : le worker doit trouver les données en base.
 */
export async function publishEvent(
  db: Db,
  queue: JobQueue,
  type: EventType,
  data: Record<string, unknown>,
  { subscriptionId }: { subscriptionId?: string } = {},
): Promise<number> {
  const envelope: EventEnvelope = { id: randomUUID(), type, createdAt: new Date().toISOString(), data };
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO webhook_deliveries (subscription_id, event_type, payload)
     SELECT s.id, $1, $2
     FROM webhook_subscriptions s
     WHERE s.active
       AND ($1 = ANY (s.event_types) OR $1 = 'ping')
       AND ($3::uuid IS NULL OR s.id = $3)
     RETURNING id`,
    [type, envelope, subscriptionId ?? null],
  );
  for (const { id } of rows) await queue.add('deliver-webhook', { deliveryId: id });
  return rows.length;
}
