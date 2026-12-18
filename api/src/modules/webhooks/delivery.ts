import type pg from 'pg';
import { signPayload } from '../../lib/hmac.js';
import type { JobHandler } from '../../lib/queue.js';

export type FetchLike = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status'>>;

const DELIVERY_TIMEOUT_MS = 5_000;

/**
 * Envoie une livraison de webhook signée (HMAC). Une réponse non 2xx ou une erreur réseau lève une exception :
 * BullMQ relance alors la tâche avec un délai exponentiel. Après la dernière tentative, la livraison passe en échec.
 */
export function createWebhookDeliverer(pool: pg.Pool, fetchImpl: FetchLike): JobHandler<'deliver-webhook'> {
  return async ({ deliveryId }, { attempt, maxAttempts }) => {
    const { rows } = await pool.query<{ status: string; eventType: string; payload: unknown; url: string; secret: string }>(
      `SELECT d.status, d.event_type AS "eventType", d.payload, s.url, s.secret
       FROM webhook_deliveries d
       JOIN webhook_subscriptions s ON s.id = d.subscription_id
       WHERE d.id = $1`,
      [deliveryId],
    );
    const delivery = rows[0];
    if (!delivery || delivery.status === 'delivered') return;

    const body = JSON.stringify(delivery.payload);
    let statusCode: number | null = null;
    let error: string | null = null;
    try {
      const response = await fetchImpl(delivery.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'FleetSync-Webhooks/1.0',
          'x-fleetsync-event': delivery.eventType,
          'x-fleetsync-delivery': String(deliveryId),
          'x-fleetsync-signature': signPayload(delivery.secret, body),
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      statusCode = response.status;
      if (!response.ok) error = `Réponse HTTP ${response.status}`;
    } catch (err) {
      error = (err as Error).message;
    }

    const lastAttempt = attempt >= maxAttempts;
    await pool.query(
      `UPDATE webhook_deliveries
       SET attempts = attempts + 1,
           last_status_code = $2,
           last_error = $3,
           status = CASE WHEN $3::text IS NULL THEN 'delivered' WHEN $4 THEN 'failed' ELSE 'pending' END,
           delivered_at = CASE WHEN $3::text IS NULL THEN now() END
       WHERE id = $1`,
      [deliveryId, statusCode, error, lastAttempt],
    );
    if (error) throw new Error(`Livraison ${deliveryId} (tentative ${attempt}/${maxAttempts}) : ${error}`);
  };
}
