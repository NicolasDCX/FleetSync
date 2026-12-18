"""Rapport mensuel de consommation par véhicule, exporté en CSV (Excel) et en Parquet (outils de BI)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import duckdb

from .reconcile import insert_rows, load

REPORT_SQL = """
CREATE TABLE anomalies (plate VARCHAR, kind VARCHAR);
"""

SUMMARY_SQL = """
CREATE TABLE report AS
WITH fuel AS (
    SELECT plate, count(*) AS pleins, round(sum(liters), 1) AS litres, round(sum(amount_eur), 2) AS montant_eur
    FROM transactions GROUP BY plate
), km AS (
    SELECT plate, max(reading_km) - min(reading_km) AS km_parcourus FROM readings GROUP BY plate
), flagged AS (
    SELECT plate, count(*) AS anomalies FROM anomalies GROUP BY plate
)
SELECT
    plate AS immatriculation,
    coalesce(v.fuel_type, 'inconnu') AS motorisation,
    coalesce(f.pleins, 0) AS pleins,
    coalesce(f.litres, 0) AS litres,
    coalesce(f.montant_eur, 0) AS montant_eur,
    k.km_parcourus,
    CASE WHEN k.km_parcourus > 0 THEN round(100 * f.litres / k.km_parcourus, 1) END AS litres_aux_100,
    CASE WHEN k.km_parcourus > 0 THEN round(f.montant_eur / k.km_parcourus, 3) END AS cout_au_km,
    coalesce(a.anomalies, 0) AS anomalies
FROM fuel f
FULL JOIN vehicles v USING (plate)
LEFT JOIN km k USING (plate)
LEFT JOIN flagged a USING (plate)
WHERE f.pleins IS NOT NULL OR k.km_parcourus IS NOT NULL
ORDER BY montant_eur DESC, immatriculation
"""


def build_monthly_report(
    vehicles: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    readings: list[dict[str, Any]],
    anomalies: list[dict[str, Any]],
    *,
    period: str,
    out_dir: Path,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / f"rapport_carburant_{period}.csv"
    parquet_path = out_dir / f"rapport_carburant_{period}.parquet"

    with duckdb.connect() as con:
        load(con, vehicles, transactions, readings)
        con.execute(REPORT_SQL)
        insert_rows(con, "INSERT INTO anomalies VALUES (?, ?)", [(a["plate"], a["kind"]) for a in anomalies])
        con.execute(SUMMARY_SQL)
        # Séparateur « ; » et virgule décimale : le fichier s'ouvre directement dans un Excel français.
        con.execute(f"COPY ({_french_decimals(con, 'report')}) TO '{_sql_path(csv_path)}' (HEADER, DELIMITER ';')")
        con.execute(f"COPY report TO '{_sql_path(parquet_path)}' (FORMAT parquet)")
        vehicles_count, liters, amount = con.execute(
            "SELECT count(*), coalesce(sum(litres), 0), coalesce(sum(montant_eur), 0) FROM report"
        ).fetchone()
        rows = con.execute("SELECT * FROM report").fetchall()
        columns = [d[0] for d in con.description]

    return {
        "period": period,
        "vehicles": vehicles_count,
        "liters": float(liters),
        "amountEur": float(amount),
        "csv": csv_path,
        "parquet": parquet_path,
        "rows": [dict(zip(columns, row, strict=True)) for row in rows],
    }


def _french_decimals(con: duckdb.DuckDBPyConnection, table: str) -> str:
    """SELECT de la table où les nombres à virgule sont écrits « 12,5 » (DuckDB n'écrit que « 12.5 »)."""
    columns = []
    for name, column_type, *_ in con.execute(f"DESCRIBE {table}").fetchall():
        if column_type == "DOUBLE" or column_type.startswith("DECIMAL"):
            columns.append(f"replace(CAST({name} AS VARCHAR), '.', ',') AS {name}")
        else:
            columns.append(name)
    return f"SELECT {', '.join(columns)} FROM {table}"


def _sql_path(path: Path) -> str:
    return path.as_posix().replace("'", "''")
