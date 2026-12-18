import type { Db } from '../../db/pool.js';
import type { TriageResult } from './triage.js';

export const INCIDENT_SELECT = `
  SELECT i.id, i.vehicle_id AS "vehicleId", v.plate AS "vehiclePlate", i.driver_id AS "driverId",
         d.full_name AS "driverName", i.occurred_at AS "occurredAt", i.description, i.status,
         i.category, i.severity, i.vehicle_immobilized AS "vehicleImmobilized", i.summary,
         i.triage_source AS "triageSource", i.created_at AS "createdAt", i.updated_at AS "updatedAt"
  FROM incidents i
  JOIN vehicles v ON v.id = i.vehicle_id
  LEFT JOIN drivers d ON d.id = i.driver_id`;

export interface Incident {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  driverId: string | null;
  driverName: string | null;
  occurredAt: string;
  description: string;
  status: 'new' | 'triaged' | 'in_progress' | 'closed';
  category: string | null;
  severity: string | null;
  vehicleImmobilized: boolean | null;
  summary: string | null;
  triageSource: 'ia' | 'regles' | 'gestionnaire' | null;
}

export async function getIncident(db: Db, id: string): Promise<Incident | undefined> {
  const { rows } = await db.query<Incident>(`${INCIDENT_SELECT} WHERE i.id = $1`, [id]);
  return rows[0];
}

export async function createIncident(
  db: Db,
  input: { vehicleId: string; driverId: string; occurredAt: string; description: string },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO incidents (vehicle_id, driver_id, occurred_at, description)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.vehicleId, input.driverId, input.occurredAt, input.description],
  );
  return rows[0]!.id;
}

/**
 * Enregistre le tri automatique, sauf si un gestionnaire a déjà qualifié le sinistre entre-temps
 * (`triage_source IS NULL`) : une décision humaine n'est jamais écrasée par la machine.
 */
export async function applyAutomaticTriage(db: Db, id: string, t: TriageResult): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE incidents
     SET category = $2, severity = $3, vehicle_immobilized = $4, summary = $5, triage_source = $6,
         status = CASE WHEN status = 'new' THEN 'triaged'::incident_status ELSE status END,
         updated_at = now()
     WHERE id = $1 AND triage_source IS NULL`,
    [id, t.category, t.severity, t.vehicle_immobilized, t.summary, t.source],
  );
  return rowCount === 1;
}
