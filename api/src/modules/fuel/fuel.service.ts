import type pg from 'pg';
import { z } from 'zod';
import { withTransaction, type Db } from '../../db/pool.js';
import type { JobHandler, JobQueue } from '../../lib/queue.js';
import { normalizePlate } from '../../lib/schemas.js';
import { publishEvent } from '../webhooks/events.js';

export const FUEL_PROVIDER = 'carbucard';

/** Données d'une transaction telles que les envoie le fournisseur (fictif) de cartes carburant « Carbucard ». */
export const ProviderTransactionSchema = z.object({
  transaction_id: z.string().min(1).max(100),
  plate: z.string().min(1).max(20),
  card_last4: z.string().regex(/^\d{4}$/),
  occurred_at: z.iso.datetime({ offset: true }),
  liters: z.number().positive().max(2_000),
  amount_eur: z.number().nonnegative().max(10_000),
  product: z.enum(['diesel', 'essence']),
  station: z.string().max(200).optional(),
});

/**
 * Traite un webhook reçu (tâche asynchrone) : valide les données, enregistre la transaction,
 * puis prévient les systèmes abonnés. Rejouer la tâche ne crée pas de doublon.
 */
export function createInboundEventProcessor(pool: pg.Pool, queue: JobQueue): JobHandler<'process-inbound-event'> {
  return async ({ inboundEventId }) => {
    const { rows } = await pool.query<{ status: string; eventType: string; payload: { data?: unknown } }>(
      `SELECT status, event_type AS "eventType", payload FROM inbound_events WHERE id = $1`,
      [inboundEventId],
    );
    const event = rows[0];
    if (!event || event.status === 'processed') return;

    if (event.eventType !== 'transaction.created') {
      await markEvent(pool, inboundEventId, 'processed', `Type d'événement ignoré : ${event.eventType}`);
      return;
    }
    const parsed = ProviderTransactionSchema.safeParse(event.payload.data);
    if (!parsed.success) {
      // Données invalides : inutile de réessayer, l'événement est marqué en échec pour analyse.
      await markEvent(pool, inboundEventId, 'failed', z.prettifyError(parsed.error));
      return;
    }
    const tx = parsed.data;
    const plate = normalizePlate(tx.plate);

    const inserted = await withTransaction(pool, async (client) => {
      const result = await client.query<{ id: number; vehicleId: string | null }>(
        `INSERT INTO fuel_transactions
           (external_id, vehicle_id, plate, card_last4, occurred_at, liters, amount_eur, product, station, source)
         VALUES ($1, (SELECT id FROM vehicles WHERE plate = $2), $2, $3, $4, $5, $6, $7, $8, 'webhook')
         ON CONFLICT (external_id) DO NOTHING
         RETURNING id, vehicle_id AS "vehicleId"`,
        [tx.transaction_id, plate, tx.card_last4, tx.occurred_at, tx.liters, tx.amount_eur, tx.product, tx.station ?? null],
      );
      await markEvent(client, inboundEventId, 'processed', null);
      return result.rows[0];
    });

    if (inserted) {
      await publishEvent(pool, queue, 'fuel_transaction.created', {
        transactionId: inserted.id,
        externalId: tx.transaction_id,
        plate,
        knownVehicle: inserted.vehicleId !== null,
        liters: tx.liters,
        amountEur: tx.amount_eur,
        occurredAt: tx.occurred_at,
      });
    }
  };
}

async function markEvent(db: Db, id: number, status: 'processed' | 'failed', error: string | null) {
  await db.query(`UPDATE inbound_events SET status = $2, error = $3, processed_at = now() WHERE id = $1`, [id, status, error]);
}

export interface ImportedTransaction {
  externalId: string;
  plate: string;
  cardLast4: string;
  occurredAt: string;
  liters: number;
  amountEur: number;
  product: 'diesel' | 'essence';
  station?: string | null;
}

/**
 * Import en masse (export CSV du fournisseur, poussé par le job Python) en une seule requête ensembliste :
 * jsonb_to_recordset transforme le tableau JSON en lignes, la jointure retrouve les véhicules,
 * ON CONFLICT ignore les transactions déjà connues (import rejouable sans doublon).
 */
export async function importTransactions(db: Db, items: ImportedTransaction[]) {
  const normalized = items.map((t) => ({ ...t, plate: normalizePlate(t.plate), station: t.station ?? null }));
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO fuel_transactions
       (external_id, vehicle_id, plate, card_last4, occurred_at, liters, amount_eur, product, station, source)
     SELECT t."externalId", v.id, t.plate, t."cardLast4", t."occurredAt", t.liters, t."amountEur", t.product, t.station, 'csv'
     FROM jsonb_to_recordset($1::jsonb) AS t(
       "externalId" text, plate text, "cardLast4" text, "occurredAt" timestamptz,
       liters numeric, "amountEur" numeric, product text, station text)
     LEFT JOIN vehicles v ON v.plate = t.plate
     ON CONFLICT (external_id) DO NOTHING
     RETURNING id`,
    [JSON.stringify(normalized)],
  );
  return { received: items.length, inserted: rows.length, skipped: items.length - rows.length };
}
