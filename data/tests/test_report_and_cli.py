from datetime import date
from pathlib import Path

import duckdb
import pytest

from fleetsync_data.cli import main, month_bounds, previous_month
from fleetsync_data.reconcile import detect_anomalies
from fleetsync_data.report import build_monthly_report


def test_rapport_mensuel_csv_et_parquet(tmp_path: Path, vehicles, transactions, readings) -> None:
    anomalies = detect_anomalies(vehicles, transactions, readings, period="2026-11")
    report = build_monthly_report(vehicles, transactions, readings, anomalies, period="2026-11", out_dir=tmp_path)

    rows = {r["immatriculation"]: r for r in report["rows"]}
    assert rows["EK-730-RZ"]["litres"] == 330.0
    assert rows["EK-730-RZ"]["km_parcourus"] == 2100
    assert rows["EK-730-RZ"]["litres_aux_100"] == 15.7
    assert rows["ZZ-999-ZZ"]["motorisation"] == "inconnu"
    assert rows["GZ-664-PA"]["anomalies"] == 1

    # CSV pour Excel (« ; » et virgule décimale) et Parquet relisible.
    csv_lines = report["csv"].read_text(encoding="utf-8").splitlines()
    assert csv_lines[0].startswith("immatriculation;motorisation;pleins;litres")
    assert any(line.startswith("EK-730-RZ;diesel;5;330,0") for line in csv_lines)
    total = duckdb.sql(f"SELECT sum(litres) FROM '{report['parquet'].as_posix()}'").fetchall()[0][0]
    assert total == pytest.approx(report["liters"])


def test_bornes_du_mois_en_heure_de_paris() -> None:
    start, end = month_bounds("2026-12")
    assert start.isoformat() == "2026-12-01T00:00:00+01:00"
    assert end.isoformat() == "2027-01-01T00:00:00+01:00"


@pytest.mark.parametrize(("today", "expected"), [(date(2026, 12, 18), "2026-11"), (date(2027, 1, 5), "2026-12")])
def test_mois_precedent(today: date, expected: str) -> None:
    assert previous_month(today) == expected


def test_import_csv_a_blanc_sans_appel_reseau(sample_export: Path, caplog) -> None:
    caplog.set_level("INFO")
    assert main(["import-csv", str(sample_export), "--dry-run"]) == 0
    assert "5 transaction(s) lue(s), 2 ligne(s) rejetée(s)" in caplog.text


def test_refuse_un_mois_mal_forme() -> None:
    assert main(["reconcile", "--month", "novembre"]) == 2
