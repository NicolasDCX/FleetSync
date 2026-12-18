"""Ligne de commande : `fleetsync-data import-csv <fichier>` et `fleetsync-data reconcile [--month AAAA-MM]`."""

from __future__ import annotations

import argparse
import logging
import sys
from datetime import date, datetime
from pathlib import Path

from .api_client import ApiError, FleetSyncClient
from .config import Settings
from .csv_import import PARIS, read_provider_export
from .reconcile import detect_anomalies
from .report import build_monthly_report

log = logging.getLogger("fleetsync_data")


def month_bounds(month: str) -> tuple[datetime, datetime]:
    """Début et fin (exclue) du mois, en heure de Paris."""
    start = datetime.strptime(month, "%Y-%m").replace(tzinfo=PARIS)
    end = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
    return start, end


def previous_month(today: date | None = None) -> str:
    today = today or datetime.now(PARIS).date()
    return f"{today.year - 1}-12" if today.month == 1 else f"{today.year}-{today.month - 1:02d}"


def cmd_import_csv(args: argparse.Namespace) -> int:
    result = read_provider_export(args.file)
    log.info("%d transaction(s) lue(s), %d ligne(s) rejetée(s)", len(result.transactions), len(result.rejected))
    for rejected in result.rejected:
        log.warning("Ligne %s rejetée : %s", rejected["line"], rejected["reason"])
    if args.dry_run or not result.transactions:
        return 0
    with FleetSyncClient(Settings.from_env()) as api:
        totals = api.import_transactions(result.transactions)
    log.info("Import : %(inserted)d nouvelle(s), %(skipped)d déjà connue(s)", totals)
    return 0


def cmd_reconcile(args: argparse.Namespace) -> int:
    month = args.month or previous_month()
    start, end = month_bounds(month)
    with FleetSyncClient(Settings.from_env()) as api:
        vehicles = api.vehicles()
        transactions = api.fuel_transactions(start, end)
        readings = api.mileage_readings(start, end)
        log.info(
            "%s : %d véhicule(s), %d transaction(s), %d relevé(s)",
            month,
            len(vehicles),
            len(transactions),
            len(readings),
        )
        anomalies = detect_anomalies(vehicles, transactions, readings, period=month)
        for a in anomalies:
            log.info("Anomalie %-22s %s %s", a["kind"], a["plate"], a["externalTransactionId"] or "")
        if not args.dry_run and anomalies:
            totals = api.push_anomalies(anomalies)
            log.info("Anomalies : %(inserted)d nouvelle(s), %(skipped)d déjà signalée(s)", totals)

    report = build_monthly_report(vehicles, transactions, readings, anomalies, period=month, out_dir=args.report_dir)
    log.info(
        "Rapport %s : %d véhicule(s), %.1f L, %.2f € -> %s",
        month,
        report["vehicles"],
        report["liters"],
        report["amountEur"],
        report["csv"],
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="fleetsync-data", description="Traitements de données FleetSync.")
    parser.add_argument("-v", "--verbose", action="store_true", help="journal détaillé")
    sub = parser.add_subparsers(dest="command", required=True)

    imp = sub.add_parser("import-csv", help="importer l'export CSV du fournisseur de cartes carburant")
    imp.add_argument("file", type=Path)
    imp.add_argument("--dry-run", action="store_true", help="lire et valider sans rien envoyer")
    imp.set_defaults(func=cmd_import_csv)

    rec = sub.add_parser("reconcile", help="rapprocher les transactions d'un mois et produire le rapport")
    rec.add_argument("--month", help="mois au format AAAA-MM (défaut : mois précédent)")
    rec.add_argument("--report-dir", type=Path, default=Path("reports"))
    rec.add_argument("--dry-run", action="store_true", help="calculer sans enregistrer les anomalies")
    rec.set_defaults(func=cmd_reconcile)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(levelname)s %(message)s")
    # httpx journalise chaque requête en INFO : seulement en mode détaillé.
    logging.getLogger("httpx").setLevel(logging.DEBUG if args.verbose else logging.WARNING)
    if args.command == "reconcile" and args.month:
        try:
            month_bounds(args.month)
        except ValueError:
            log.error("Mois invalide : %s (format attendu AAAA-MM)", args.month)
            return 2
    try:
        return args.func(args)
    except ApiError as err:
        log.error("%s", err)
        return 1


if __name__ == "__main__":
    sys.exit(main())
