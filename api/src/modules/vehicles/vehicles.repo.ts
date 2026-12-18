import type { Db } from '../../db/pool.js';
import { likePattern } from '../../lib/schemas.js';

export type VehicleStatus = 'active' | 'maintenance' | 'retired';
export type FuelType = 'diesel' | 'essence' | 'hybride' | 'electrique';

export interface Vehicle {
  id: string;
  plate: string;
  make: string;
  model: string;
  fuelType: FuelType;
  tankCapacityL: number | null;
  odometerKm: number;
  status: VehicleStatus;
  nextServiceAt: string | null;
  nextInspectionAt: string | null;
  /** Prochaine échéance (entretien ou contrôle technique), et nombre de jours restants. */
  nextDueAt: string | null;
  daysUntilDue: number | null;
  clientId: string;
  clientName: string;
  assignedDriverId: string | null;
  driverName: string | null;
}

// Les alias entre guillemets produisent directement des objets en camelCase, sans couche de conversion.
const VEHICLE_SELECT = `
  SELECT v.id, v.plate, v.make, v.model,
         v.fuel_type AS "fuelType", v.tank_capacity_l AS "tankCapacityL", v.odometer_km AS "odometerKm",
         v.status, v.next_service_at AS "nextServiceAt", v.next_inspection_at AS "nextInspectionAt",
         LEAST(v.next_service_at, v.next_inspection_at) AS "nextDueAt",
         LEAST(v.next_service_at, v.next_inspection_at) - current_date AS "daysUntilDue",
         v.client_id AS "clientId", c.name AS "clientName",
         v.assigned_driver_id AS "assignedDriverId", d.full_name AS "driverName"
  FROM vehicles v
  JOIN clients c ON c.id = v.client_id
  LEFT JOIN drivers d ON d.id = v.assigned_driver_id`;

export interface VehicleFilters {
  status?: VehicleStatus;
  clientId?: string;
  search?: string;
  dueWithinDays?: number;
  sort?: 'immatriculation' | 'echeance' | 'kilometrage';
  page: number;
  pageSize: number;
}

// Tri sur les colonnes de la sous-requête (alias camelCase).
const SORTS: Record<NonNullable<VehicleFilters['sort']>, string> = {
  immatriculation: 'plate',
  echeance: '"nextDueAt" ASC NULLS LAST, plate',
  kilometrage: '"odometerKm" DESC, plate',
};

export async function listVehicles(db: Db, f: VehicleFilters) {
  const where: string[] = [];
  const params: unknown[] = [];
  const param = (value: unknown) => `$${params.push(value)}`;

  if (f.status) where.push(`v.status = ${param(f.status)}`);
  if (f.clientId) where.push(`v.client_id = ${param(f.clientId)}`);
  if (f.search) {
    const p = param(likePattern(f.search));
    where.push(`(v.plate ILIKE ${p} OR v.make ILIKE ${p} OR v.model ILIKE ${p} OR d.full_name ILIKE ${p})`);
  }
  if (f.dueWithinDays !== undefined) {
    where.push(`LEAST(v.next_service_at, v.next_inspection_at) <= current_date + ${param(f.dueWithinDays)}::int`);
  }

  // count(*) OVER () : le total pour la pagination, calculé dans la même requête.
  const sql = `
    SELECT *, count(*) OVER () AS "totalCount" FROM (${VEHICLE_SELECT}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}) v
    ORDER BY ${SORTS[f.sort ?? 'immatriculation']}
    LIMIT ${param(f.pageSize)} OFFSET ${param((f.page - 1) * f.pageSize)}`;
  const { rows } = await db.query<Vehicle & { totalCount: number }>(sql, params);
  return {
    items: rows.map(({ totalCount: _, ...vehicle }) => vehicle),
    total: rows[0]?.totalCount ?? 0,
    page: f.page,
    pageSize: f.pageSize,
  };
}

export async function getVehicle(db: Db, id: string): Promise<Vehicle | undefined> {
  const { rows } = await db.query<Vehicle>(`${VEHICLE_SELECT} WHERE v.id = $1`, [id]);
  return rows[0];
}

export async function getVehicleByDriver(db: Db, driverId: string): Promise<Vehicle | undefined> {
  const { rows } = await db.query<Vehicle>(`${VEHICLE_SELECT} WHERE v.assigned_driver_id = $1`, [driverId]);
  return rows[0];
}

/** Fiche véhicule : informations, derniers relevés, derniers pleins, anomalies et échéances ouvertes. */
export async function getVehicleDetail(db: Db, id: string) {
  const vehicle = await getVehicle(db, id);
  if (!vehicle) return undefined;
  const [mileage, fuel, anomalies, alerts] = await Promise.all([
    db.query(
      `SELECT r.id, r.reading_km AS "readingKm", r.source, r.read_at AS "readAt", d.full_name AS "driverName"
       FROM mileage_readings r LEFT JOIN drivers d ON d.id = r.driver_id
       WHERE r.vehicle_id = $1 ORDER BY r.read_at DESC LIMIT 10`,
      [id],
    ),
    db.query(
      `SELECT id, external_id AS "externalId", occurred_at AS "occurredAt", liters, amount_eur AS "amountEur",
              product, station, source
       FROM fuel_transactions WHERE vehicle_id = $1 ORDER BY occurred_at DESC LIMIT 10`,
      [id],
    ),
    db.query(
      `SELECT id, kind, details, detected_at AS "detectedAt"
       FROM anomalies WHERE vehicle_id = $1 AND resolved_at IS NULL ORDER BY detected_at DESC`,
      [id],
    ),
    db.query(
      `SELECT id, kind, due_date AS "dueDate" FROM alerts
       WHERE vehicle_id = $1 AND acknowledged_at IS NULL ORDER BY due_date`,
      [id],
    ),
  ]);
  return {
    ...vehicle,
    mileageReadings: mileage.rows,
    fuelTransactions: fuel.rows,
    openAnomalies: anomalies.rows,
    openAlerts: alerts.rows,
  };
}

export interface NewVehicle {
  clientId: string;
  plate: string;
  make: string;
  model: string;
  fuelType: FuelType;
  tankCapacityL?: number | null;
  odometerKm?: number;
  nextServiceAt?: string | null;
  nextInspectionAt?: string | null;
}

export async function createVehicle(db: Db, v: NewVehicle): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO vehicles (client_id, plate, make, model, fuel_type, tank_capacity_l, odometer_km,
                           next_service_at, next_inspection_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      v.clientId,
      v.plate,
      v.make,
      v.model,
      v.fuelType,
      v.fuelType === 'electrique' ? null : (v.tankCapacityL ?? null),
      v.odometerKm ?? 0,
      v.nextServiceAt ?? null,
      v.nextInspectionAt ?? null,
    ],
  );
  return rows[0]!.id;
}

export interface VehiclePatch {
  make?: string;
  model?: string;
  status?: VehicleStatus;
  nextServiceAt?: string | null;
  nextInspectionAt?: string | null;
  assignedDriverId?: string | null;
}

// Liste blanche champ API -> colonne : seuls ces champs sont modifiables, sans concaténer de saisie utilisateur.
const PATCHABLE: Record<keyof VehiclePatch, string> = {
  make: 'make',
  model: 'model',
  status: 'status',
  nextServiceAt: 'next_service_at',
  nextInspectionAt: 'next_inspection_at',
  assignedDriverId: 'assigned_driver_id',
};

export async function updateVehicle(db: Db, id: string, patch: VehiclePatch): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [field, column] of Object.entries(PATCHABLE) as [keyof VehiclePatch, string][]) {
    if (patch[field] !== undefined) sets.push(`${column} = $${params.push(patch[field])}`);
  }
  if (sets.length === 0) return (await getVehicle(db, id)) !== undefined;
  const { rowCount } = await db.query(
    `UPDATE vehicles SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`,
    params,
  );
  return rowCount === 1;
}
