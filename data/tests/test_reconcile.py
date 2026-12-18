from typing import Any

from fleetsync_data.reconcile import Thresholds, detect_anomalies, fingerprint


def kinds_by_transaction(anomalies: list[dict[str, Any]]) -> set[tuple[str, str, str | None]]:
    return {(a["kind"], a["plate"], a["externalTransactionId"]) for a in anomalies}


def test_detecte_chaque_regle_sans_faux_positif(vehicles, transactions, readings) -> None:
    anomalies = detect_anomalies(vehicles, transactions, readings, period="2026-11")

    assert kinds_by_transaction(anomalies) == {
        ("depassement_reservoir", "GH-482-KL", "T2"),
        ("mauvais_carburant", "HB-105-MN", "T3"),
        ("mauvais_carburant", "FS-908-TD", "T6"),
        ("pleins_rapproches", "GZ-664-PA", "T5"),
        ("plaque_inconnue", "ZZ-999-ZZ", "T7"),
        ("surconsommation", "EK-730-RZ", None),
    }


def test_detaille_chaque_anomalie(vehicles, transactions, readings) -> None:
    anomalies = {
        a["kind"] + a["plate"]: a for a in detect_anomalies(vehicles, transactions, readings, period="2026-11")
    }

    assert anomalies["pleins_rapprochesGZ-664-PA"]["details"] == {
        "transactionPrecedente": "T4",
        "minutesDepuisPrecedent": 75,
        "periode": "2026-11",
    }
    # 330 L pour 2 100 km : 15,7 L/100 km
    assert anomalies["surconsommationEK-730-RZ"]["details"] == {
        "litres": 330.0,
        "kmParcourus": 2100,
        "litresAux100": 15.7,
        "seuil": 12.0,
        "periode": "2026-11",
    }


def test_les_seuils_sont_parametrables(vehicles, transactions, readings) -> None:
    lenient = Thresholds(tank_tolerance=1.2, close_fill_hours=1, max_liters_per_100km=20)
    kinds = {
        a["kind"] for a in detect_anomalies(vehicles, transactions, readings, period="2026-11", thresholds=lenient)
    }
    assert kinds == {"mauvais_carburant", "plaque_inconnue"}


def test_ignore_la_consommation_sur_un_kilometrage_trop_faible(vehicles, transactions) -> None:
    short_trip = [
        {"plate": "EK-730-RZ", "readingKm": 130_100, "readAt": "2026-11-01T00:00:00+01:00"},
        {"plate": "EK-730-RZ", "readingKm": 130_250, "readAt": "2026-11-28T00:00:00+01:00"},
    ]
    kinds = {a["kind"] for a in detect_anomalies(vehicles, transactions, short_trip, period="2026-11")}
    assert "surconsommation" not in kinds


def test_les_empreintes_sont_stables_et_uniques(vehicles, transactions, readings) -> None:
    first = detect_anomalies(vehicles, transactions, readings, period="2026-11")
    second = detect_anomalies(vehicles, list(reversed(transactions)), readings, period="2026-11")
    assert [a["fingerprint"] for a in first] == [a["fingerprint"] for a in second]
    assert len({a["fingerprint"] for a in first}) == len(first)
    # La surconsommation, sans transaction associée, dépend de la période.
    assert fingerprint("surconsommation", "EK-730-RZ:2026-11") != fingerprint("surconsommation", "EK-730-RZ:2026-12")


def test_aucune_donnee_aucune_anomalie(vehicles) -> None:
    assert detect_anomalies(vehicles, [], [], period="2026-11") == []
