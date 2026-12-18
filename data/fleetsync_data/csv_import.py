"""Lecture de l'export mensuel du fournisseur de cartes carburant (fichier CSV « à la française »).

Avant : un gestionnaire ressaisissait ces lignes à la main. Ici, DuckDB lit le fichier, normalise chaque
champ en SQL, et les lignes illisibles sont mises de côté avec leur motif au lieu de bloquer tout l'import.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import duckdb

PARIS = ZoneInfo("Europe/Paris")

# Colonnes de l'export :
# « N° transaction;Date;Heure;Immatriculation;N° carte;Produit;Quantité (L);Montant TTC (€);Station »
NORMALIZE_SQL = """
WITH raw AS (
    SELECT * FROM read_csv(?, delim = ';', header = true, all_varchar = true)
), parsed AS (
    SELECT
        trim("N° transaction") AS external_id,
        regexp_replace(upper(coalesce("Immatriculation", '')), '[^A-Z0-9]', '', 'g') AS plate_compact,
        right(regexp_replace(coalesce("N° carte", ''), '[^0-9]', '', 'g'), 4) AS card_last4,
        try_strptime(trim("Date") || ' ' || trim("Heure"), '%d/%m/%Y %H:%M') AS occurred_local,
        TRY_CAST(replace(replace(trim("Quantité (L)"), ' ', ''), ',', '.') AS DECIMAL(8, 2)) AS liters,
        TRY_CAST(replace(replace(trim("Montant TTC (€)"), ' ', ''), ',', '.') AS DECIMAL(10, 2)) AS amount_eur,
        CASE upper(trim("Produit"))
            WHEN 'GAZOLE' THEN 'diesel'
            WHEN 'GAZOLE+' THEN 'diesel'
            WHEN 'SP95' THEN 'essence'
            WHEN 'SP95-E10' THEN 'essence'
            WHEN 'SP98' THEN 'essence'
        END AS product,
        nullif(trim("Station"), '') AS station,
        "Produit" AS raw_product
    FROM raw
)
SELECT
    external_id,
    CASE WHEN regexp_matches(plate_compact, '^[A-Z]{2}[0-9]{3}[A-Z]{2}$')
         THEN plate_compact[1:2] || '-' || plate_compact[3:5] || '-' || plate_compact[6:7]
         ELSE plate_compact END AS plate,
    card_last4, occurred_local, liters, amount_eur, product, station,
    concat_ws(', ',
        CASE WHEN coalesce(external_id, '') = '' THEN 'numéro de transaction manquant' END,
        CASE WHEN plate_compact = '' THEN 'immatriculation manquante' END,
        CASE WHEN length(card_last4) <> 4 THEN 'numéro de carte illisible' END,
        CASE WHEN occurred_local IS NULL THEN 'date ou heure invalide' END,
        CASE WHEN liters IS NULL OR liters <= 0 THEN 'quantité invalide' END,
        CASE WHEN amount_eur IS NULL OR amount_eur < 0 THEN 'montant invalide' END,
        CASE WHEN product IS NULL THEN 'produit inconnu (' || coalesce(raw_product, 'vide') || ')' END
    ) AS problems
FROM parsed
"""


@dataclass
class ImportResult:
    transactions: list[dict[str, Any]] = field(default_factory=list)
    rejected: list[dict[str, Any]] = field(default_factory=list)


def read_provider_export(path: Path) -> ImportResult:
    """Transactions prêtes pour l'API, et lignes rejetées avec leur numéro de ligne dans le fichier."""
    with duckdb.connect() as con:
        rows = con.execute(NORMALIZE_SQL, [str(path)]).fetchall()

    result = ImportResult()
    for line, (external_id, plate, card, occurred, liters, amount, product, station, problems) in enumerate(
        rows,
        start=2,  # ligne 1 = en-tête
    ):
        if problems:
            result.rejected.append({"line": line, "externalId": external_id, "reason": problems})
            continue
        result.transactions.append(
            {
                "externalId": external_id,
                "plate": plate,
                "cardLast4": card,
                "occurredAt": _paris_to_iso(occurred),
                "liters": float(liters),
                "amountEur": float(amount),
                "product": product,
                "station": station,
            }
        )
    return result


def _paris_to_iso(local: datetime) -> str:
    """L'export donne l'heure locale ; l'API attend une date ISO 8601 avec fuseau (heure d'été comprise)."""
    return local.replace(tzinfo=PARIS).isoformat()
