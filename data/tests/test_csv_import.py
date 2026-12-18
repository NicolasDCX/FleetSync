from pathlib import Path

from fleetsync_data.csv_import import read_provider_export

HEADER = "N° transaction;Date;Heure;Immatriculation;N° carte;Produit;Quantité (L);Montant TTC (€);Station\n"


def test_lit_et_normalise_l_export(sample_export: Path) -> None:
    result = read_provider_export(sample_export)

    assert [t["externalId"] for t in result.transactions] == [
        "CBC-700101",
        "CBC-700102",
        "CBC-700103",
        "CBC-700104",
        "CBC-700107",
    ]
    second = result.transactions[1]
    assert second == {
        "externalId": "CBC-700102",
        "plate": "FT-219-BC",  # saisi « ft219bc »
        "cardLast4": "3310",  # seuls les 4 derniers chiffres sont conservés
        "occurredAt": "2026-11-06T12:15:00+01:00",  # heure de Paris, en ISO 8601
        "liters": 39.8,  # virgule décimale
        "amountEur": 68.46,
        "product": "diesel",  # « Gazole »
        "station": "Total Rouen Nord",
    }
    assert result.transactions[2]["product"] == "essence"  # « SP95-E10 »


def test_met_de_cote_les_lignes_illisibles_avec_leur_motif(sample_export: Path) -> None:
    result = read_provider_export(sample_export)
    assert result.rejected == [
        {"line": 6, "externalId": "CBC-700105", "reason": "date ou heure invalide"},
        {"line": 7, "externalId": "CBC-700106", "reason": "produit inconnu (GPL)"},
    ]


def test_tient_compte_de_l_heure_d_ete(tmp_path: Path) -> None:
    export = tmp_path / "ete.csv"
    export.write_text(HEADER + "CBC-1;15/07/2026;09:30;GH-482-KL;4821;Gazole;40;68,80;Esso\n", encoding="utf-8")
    assert read_provider_export(export).transactions[0]["occurredAt"] == "2026-07-15T09:30:00+02:00"


def test_cumule_les_motifs_de_rejet(tmp_path: Path) -> None:
    export = tmp_path / "erreurs.csv"
    export.write_text(HEADER + ";15/07/2026;09:30;;12;Gazole;-4;abc;Esso\n", encoding="utf-8")
    reason = read_provider_export(export).rejected[0]["reason"]
    for problem in ["numéro de transaction manquant", "immatriculation manquante", "numéro de carte illisible"]:
        assert problem in reason
    assert "quantité invalide" in reason
    assert "montant invalide" in reason
