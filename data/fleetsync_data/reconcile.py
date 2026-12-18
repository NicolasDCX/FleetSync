"""Rapprochement des transactions carburant avec le référentiel des véhicules et les relevés kilométriques.

Les données de la période sont chargées dans une base DuckDB en mémoire, puis chaque règle métier
est une requête SQL lisible et testable séparément.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Any

import duckdb


@dataclass(frozen=True)
class Thresholds:
    tank_tolerance: float = 1.05  # 5 % de marge sur la capacité constructeur
    close_fill_hours: int = 3  # deux pleins du même véhicule à moins de 3 h
    max_liters_per_100km: float = 12.0
    min_km_for_consumption: int = 300  # en dessous, la consommation n'est pas significative


SCHEMA = """
CREATE TABLE vehicles (plate VARCHAR PRIMARY KEY, fuel_type VARCHAR, tank_capacity_l DOUBLE);
CREATE TABLE transactions (
    external_id VARCHAR PRIMARY KEY, plate VARCHAR, occurred_at TIMESTAMPTZ,
    liters DOUBLE, amount_eur DOUBLE, product VARCHAR, station VARCHAR
);
CREATE TABLE readings (plate VARCHAR, reading_km INTEGER, read_at TIMESTAMPTZ);
-- Transactions enrichies du véhicule (LEFT JOIN : une plaque inconnue garde des colonnes NULL).
CREATE VIEW tx AS
    SELECT t.*, v.fuel_type, v.tank_capacity_l, v.plate IS NOT NULL AS known_vehicle
    FROM transactions t LEFT JOIN vehicles v USING (plate);
"""

# Une règle = une requête. Chaque ligne rendue : (immatriculation, id de transaction ou NULL, détails).
RULES: dict[str, str] = {
    # Carte utilisée pour un véhicule absent de la flotte (carte prêtée, véhicule personnel...).
    "plaque_inconnue": """
        SELECT plate, external_id, {'litres': liters, 'station': station, 'date': occurred_at::VARCHAR}
        FROM tx WHERE NOT known_vehicle
    """,
    # Plus de litres que le réservoir ne peut en contenir : plein d'un autre véhicule ou jerrican.
    "depassement_reservoir": """
        SELECT plate, external_id, {'litres': liters, 'capaciteReservoirL': tank_capacity_l}
        FROM tx
        WHERE known_vehicle AND tank_capacity_l IS NOT NULL AND liters > tank_capacity_l * $tank_tolerance
    """,
    # Produit incompatible avec la motorisation (ou carburant pour un véhicule électrique).
    "mauvais_carburant": """
        SELECT plate, external_id, {'produit': product, 'motorisation': fuel_type}
        FROM tx
        WHERE known_vehicle
          AND (fuel_type = 'electrique'
               OR (fuel_type = 'diesel' AND product <> 'diesel')
               OR (fuel_type IN ('essence', 'hybride') AND product <> 'essence'))
    """,
    # Deux pleins rapprochés : la fonction de fenêtre LAG compare chaque plein au précédent du même véhicule.
    "pleins_rapproches": """
        SELECT plate, external_id,
               {'transactionPrecedente': previous_id,
                'minutesDepuisPrecedent': date_diff('minute', previous_at, occurred_at)}
        FROM (
            SELECT *, lag(occurred_at) OVER w AS previous_at, lag(external_id) OVER w AS previous_id
            FROM tx WHERE known_vehicle
            WINDOW w AS (PARTITION BY plate ORDER BY occurred_at)
        )
        WHERE previous_at IS NOT NULL AND occurred_at - previous_at < to_hours($close_fill_hours)
    """,
    # Consommation de la période (litres achetés / km parcourus) au-dessus du seuil.
    "surconsommation": """
        WITH km AS (
            SELECT plate, max(reading_km) - min(reading_km) AS km_driven FROM readings GROUP BY plate
        )
        SELECT plate, NULL,
               {'litres': round(sum(liters), 1), 'kmParcourus': any_value(km_driven),
                'litresAux100': round(100 * sum(liters) / any_value(km_driven), 1),
                'seuil': $max_liters_per_100km}
        FROM tx JOIN km USING (plate)
        WHERE known_vehicle AND km_driven >= $min_km_for_consumption
        GROUP BY plate
        HAVING 100 * sum(liters) / any_value(km_driven) > $max_liters_per_100km
    """,
}


def load(
    con: duckdb.DuckDBPyConnection,
    vehicles: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    readings: list[dict[str, Any]],
) -> None:
    con.execute(SCHEMA)
    insert_rows(
        con,
        "INSERT INTO vehicles VALUES (?, ?, ?)",
        [(v["plate"], v["fuelType"], v.get("tankCapacityL")) for v in vehicles],
    )
    insert_rows(
        con,
        "INSERT INTO transactions VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            (t["externalId"], t["plate"], t["occurredAt"], t["liters"], t["amountEur"], t["product"], t.get("station"))
            for t in transactions
        ],
    )
    insert_rows(
        con,
        "INSERT INTO readings VALUES (?, ?, ?)",
        [(r["plate"], r["readingKm"], r["readAt"]) for r in readings],
    )


def insert_rows(con: duckdb.DuckDBPyConnection, sql: str, rows: list[tuple[Any, ...]]) -> None:
    # DuckDB refuse un executemany sans ligne : un mois sans transaction est pourtant un cas normal.
    if rows:
        con.executemany(sql, rows)


def detect_anomalies(
    vehicles: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    *,
    period: str,
    thresholds: Thresholds = Thresholds(),
) -> list[dict[str, Any]]:
    """Anomalies au format attendu par l'API, triées par type puis par immatriculation."""
    params = {
        "tank_tolerance": thresholds.tank_tolerance,
        "close_fill_hours": thresholds.close_fill_hours,
        "max_liters_per_100km": thresholds.max_liters_per_100km,
        "min_km_for_consumption": thresholds.min_km_for_consumption,
    }
    anomalies: list[dict[str, Any]] = []
    with duckdb.connect() as con:
        load(con, vehicles, transactions, readings)
        for kind, sql in RULES.items():
            # Chaque requête ne reçoit que les paramètres qu'elle utilise.
            used = {k: v for k, v in params.items() if f"${k}" in sql}
            for plate, external_id, details in con.execute(sql, used).fetchall():
                anomalies.append(
                    {
                        "fingerprint": fingerprint(kind, external_id or f"{plate}:{period}"),
                        "kind": kind,
                        "plate": plate,
                        "externalTransactionId": external_id,
                        "details": {**details, "periode": period},
                    }
                )
    return sorted(anomalies, key=lambda a: (a["kind"], a["plate"], a["externalTransactionId"] or ""))


def fingerprint(kind: str, key: str) -> str:
    """Identifiant stable d'une anomalie : relancer le rapprochement ne la crée pas deux fois."""
    return hashlib.sha256(f"{kind}|{key}".encode()).hexdigest()[:32]
