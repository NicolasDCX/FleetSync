import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { withTransaction } from './pool.js';

/** Identifiant (claim "sub") du compte Keycloak de démonstration « chauffeur@demo.fr ». */
export const DEMO_DRIVER_SUBJECT = 'c4a7e1b2-3d5f-4a6b-8c9d-0e1f2a3b4c71';

const CLIENTS = ['Transports Leroy', 'Ambulances Caux Santé'] as const;

const DRIVERS = [
  { name: 'Camille Martin', email: 'chauffeur@demo.fr', client: 0, subject: DEMO_DRIVER_SUBJECT },
  { name: 'Hugo Lefebvre', email: 'hugo.lefebvre@leroy.example', client: 0 },
  { name: 'Inès Moreau', email: 'ines.moreau@leroy.example', client: 0 },
  { name: 'Lucas Petit', email: 'lucas.petit@cauxsante.example', client: 1 },
  { name: 'Sarah Garnier', email: 'sarah.garnier@cauxsante.example', client: 1 },
  { name: 'Thomas Roux', email: 'thomas.roux@cauxsante.example', client: 1 },
];

// Échéances exprimées en jours à partir d'aujourd'hui : la démo reste parlante quelle que soit la date.
const VEHICLES = [
  { plate: 'GH-482-KL', make: 'Renault', model: 'Kangoo', fuel: 'diesel', tank: 60, km: 48_210, driver: 0, client: 0, service: 12, inspection: 140 },
  { plate: 'FT-219-BC', make: 'Peugeot', model: 'Partner', fuel: 'diesel', tank: 53, km: 87_350, driver: 1, client: 0, service: 45, inspection: 21 },
  { plate: 'EK-730-RZ', make: 'Renault', model: 'Master', fuel: 'diesel', tank: 80, km: 132_400, driver: 2, client: 0, service: -3, inspection: 200, status: 'maintenance' },
  { plate: 'HB-105-MN', make: 'Citroën', model: 'Berlingo', fuel: 'essence', tank: 50, km: 23_110, driver: 3, client: 1, service: 90, inspection: 300 },
  { plate: 'GZ-664-PA', make: 'Toyota', model: 'Corolla', fuel: 'hybride', tank: 43, km: 61_870, driver: 4, client: 1, service: 8, inspection: 25 },
  { plate: 'FS-908-TD', make: 'Renault', model: 'Zoe', fuel: 'electrique', tank: null, km: 39_500, driver: 5, client: 1, service: 160, inspection: 9 },
  { plate: 'DM-377-XW', make: 'Ford', model: 'Transit', fuel: 'diesel', tank: 80, km: 158_900, driver: null, client: 0, service: 30, inspection: 400 },
  { plate: 'CA-512-JL', make: 'Peugeot', model: '208', fuel: 'essence', tank: 44, km: 95_400, driver: null, client: 1, service: null, inspection: null, status: 'retired' },
] as const;

// Relevés du mois dernier (début, fin) : servent au calcul de consommation du rapprochement.
const READINGS: [plate: string, startKm: number, endKm: number][] = [
  ['GH-482-KL', 46_200, 47_950],
  ['FT-219-BC', 85_900, 87_100],
  ['EK-730-RZ', 130_100, 132_200],
  ['HB-105-MN', 22_050, 22_900],
  ['GZ-664-PA', 60_600, 61_700],
  ['DM-377-XW', 157_800, 158_700],
];

/**
 * Transactions carburant du mois dernier. Certaines sont des anomalies volontaires, pour la démonstration :
 * dépassement de réservoir, mauvais carburant, pleins rapprochés, plaque inconnue, surconsommation.
 */
const FUEL: [plate: string, day: number, hour: number, minute: number, liters: number, product: 'diesel' | 'essence'][] = [
  ['GH-482-KL', 3, 8, 10, 46.2, 'diesel'],
  ['GH-482-KL', 12, 17, 45, 44.8, 'diesel'],
  ['GH-482-KL', 24, 7, 30, 47.5, 'diesel'],
  ['FT-219-BC', 5, 12, 0, 41.0, 'diesel'],
  ['FT-219-BC', 18, 9, 15, 71.3, 'diesel'], // réservoir de 53 L
  ['EK-730-RZ', 2, 6, 50, 68.0, 'diesel'],
  ['EK-730-RZ', 8, 18, 5, 66.4, 'diesel'],
  ['EK-730-RZ', 14, 7, 40, 64.9, 'diesel'],
  ['EK-730-RZ', 20, 16, 20, 67.2, 'diesel'],
  ['EK-730-RZ', 27, 8, 0, 63.8, 'diesel'], // ~15,8 L/100 km
  ['HB-105-MN', 6, 10, 30, 38.5, 'essence'],
  ['HB-105-MN', 21, 13, 10, 35.0, 'diesel'], // véhicule essence
  ['GZ-664-PA', 9, 9, 0, 33.1, 'essence'],
  ['GZ-664-PA', 14, 10, 5, 38.0, 'essence'],
  ['GZ-664-PA', 14, 11, 20, 35.2, 'essence'], // deux pleins à 1 h 15 d'intervalle
  ['FS-908-TD', 16, 15, 0, 30.0, 'essence'], // véhicule électrique
  ['ZZ-999-ZZ', 19, 19, 30, 52.0, 'diesel'], // plaque inconnue de la flotte
  ['DM-377-XW', 11, 7, 10, 72.4, 'diesel'],
];

const STATIONS = ['Total Rouen Nord', 'Esso Yvetot', 'Intermarché Barentin', 'BP Bolbec', 'Leclerc Le Havre'];
const PRICE = { diesel: 1.72, essence: 1.86 };

export async function isEmpty(pool: pg.Pool): Promise<boolean> {
  const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM vehicles');
  return rows[0]!.n === 0;
}

/** Jeu de données de démonstration (entreprises et personnes fictives). */
export async function seedDemoData(pool: pg.Pool): Promise<void> {
  await withTransaction(pool, async (tx) => {
    const clientIds = CLIENTS.map(() => randomUUID());
    const driverIds = DRIVERS.map(() => randomUUID());

    for (const [i, name] of CLIENTS.entries()) {
      await tx.query('INSERT INTO clients (id, name) VALUES ($1, $2)', [clientIds[i], name]);
    }
    for (const [i, d] of DRIVERS.entries()) {
      await tx.query('INSERT INTO drivers (id, client_id, full_name, email, oidc_subject) VALUES ($1, $2, $3, $4, $5)', [
        driverIds[i],
        clientIds[d.client],
        d.name,
        d.email,
        'subject' in d ? d.subject : null,
      ]);
    }
    for (const v of VEHICLES) {
      await tx.query(
        `INSERT INTO vehicles (client_id, plate, make, model, fuel_type, tank_capacity_l, odometer_km, status,
                               next_service_at, next_inspection_at, assigned_driver_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                 current_date + $9::int, current_date + $10::int, $11)`,
        [
          clientIds[v.client],
          v.plate,
          v.make,
          v.model,
          v.fuel,
          v.tank,
          v.km,
          'status' in v ? v.status : 'active',
          v.service,
          v.inspection,
          v.driver === null ? null : driverIds[v.driver],
        ],
      );
    }

    const lastMonth = `date_trunc('month', now()) - interval '1 month'`;
    for (const [plate, startKm, endKm] of READINGS) {
      await tx.query(
        `INSERT INTO mileage_readings (vehicle_id, driver_id, reading_km, source, read_at)
         SELECT v.id, v.assigned_driver_id, r.km, 'telematics', ${lastMonth} + r.offset_days * interval '1 day'
         FROM vehicles v, (VALUES ($2::int, 0), ($3::int, 27)) AS r(km, offset_days)
         WHERE v.plate = $1`,
        [plate, startKm, endKm],
      );
    }

    for (const [n, [plate, day, hour, minute, liters, product]] of FUEL.entries()) {
      await tx.query(
        `INSERT INTO fuel_transactions (external_id, vehicle_id, plate, card_last4, occurred_at, liters, amount_eur,
                                        product, station, source)
         VALUES ($1, (SELECT id FROM vehicles WHERE plate = $2), $2, $3,
                 ${lastMonth} + make_interval(days => $4, hours => $5, mins => $6), $7, $8, $9, $10, 'csv')`,
        [
          `CBC-${String(100_001 + n)}`,
          plate,
          String(4_000 + ((n * 37) % 6_000)).padStart(4, '0'),
          day - 1,
          hour,
          minute,
          liters,
          Math.round(liters * PRICE[product] * 100) / 100,
          product,
          STATIONS[n % STATIONS.length],
        ],
      );
    }

    // Historique des 2 à 5 mois précédents (trois pleins par mois et par véhicule thermique), pour le graphique.
    await tx.query(
      `INSERT INTO fuel_transactions (external_id, vehicle_id, plate, card_last4, occurred_at, liters, amount_eur,
                                      product, station, source)
       SELECT 'CBC-H' || to_char(h.month, 'YYYYMM') || '-' || replace(v.plate, '-', '') || '-' || f.n,
              v.id, v.plate, lpad((abs(hashtext(v.plate)) % 10000)::text, 4, '0'),
              h.month + make_interval(days => f.n * 9 - 6, hours => 7 + f.n),
              h.liters,
              round(h.liters * CASE v.fuel_type WHEN 'diesel' THEN $1::numeric ELSE $2::numeric END, 2),
              CASE v.fuel_type WHEN 'diesel' THEN 'diesel' ELSE 'essence' END,
              'Total Rouen Nord', 'csv'
       FROM vehicles v
       CROSS JOIN generate_series(2, 5) AS m(months_ago)
       CROSS JOIN generate_series(1, 3) AS f(n)
       CROSS JOIN LATERAL (
         SELECT date_trunc('month', now()) - make_interval(months => m.months_ago) AS month,
                round(v.tank_capacity_l * (0.62 + 0.06 * ((f.n + m.months_ago) % 4)), 2) AS liters
       ) h
       WHERE v.fuel_type <> 'electrique' AND v.status <> 'retired'`,
      [PRICE.diesel, PRICE.essence],
    );

    // Deux pleins ce mois-ci, pour le tableau de bord.
    for (const [n, plate] of ['GH-482-KL', 'FT-219-BC'].entries()) {
      await tx.query(
        `INSERT INTO fuel_transactions (external_id, vehicle_id, plate, card_last4, occurred_at, liters, amount_eur,
                                        product, station, source)
         SELECT $1, id, plate, '4821', date_trunc('month', now()) + interval '8 hours', $2, $3, 'diesel', 'Esso Yvetot', 'webhook'
         FROM vehicles WHERE plate = $4`,
        [`CBC-${200_001 + n}`, 42 + n * 3, Math.round((42 + n * 3) * PRICE.diesel * 100) / 100, plate],
      );
    }

    await tx.query(
      `INSERT INTO incidents (vehicle_id, driver_id, occurred_at, description, status, category, severity,
                              vehicle_immobilized, summary, triage_source)
       SELECT v.id, v.assigned_driver_id, now() - interval '2 days',
              'Accrochage en marche arrière sur le parking d''un client. Pare-choc arrière enfoncé, feu intact, le véhicule roule normalement.',
              'triaged', 'accident', 'moyenne', false,
              'Accrochage en marche arrière sur un parking, pare-choc arrière enfoncé, véhicule utilisable.', 'regles'
       FROM vehicles v WHERE v.plate = 'FT-219-BC'`,
    );
  });
}
