from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

SAMPLES = Path(__file__).resolve().parents[1] / "samples"


@pytest.fixture
def sample_export() -> Path:
    return SAMPLES / "carbucard_export_2026-11.csv"


@pytest.fixture
def vehicles() -> list[dict[str, Any]]:
    return [
        {"plate": "GH-482-KL", "fuelType": "diesel", "tankCapacityL": 60},
        {"plate": "HB-105-MN", "fuelType": "essence", "tankCapacityL": 50},
        {"plate": "GZ-664-PA", "fuelType": "hybride", "tankCapacityL": 43},
        {"plate": "FS-908-TD", "fuelType": "electrique", "tankCapacityL": None},
        {"plate": "EK-730-RZ", "fuelType": "diesel", "tankCapacityL": 80},
    ]


def tx(external_id: str, plate: str, when: str, liters: float, product: str = "diesel") -> dict[str, Any]:
    return {
        "externalId": external_id,
        "plate": plate,
        "occurredAt": when,
        "liters": liters,
        "amountEur": round(liters * 1.72, 2),
        "product": product,
        "station": "Esso Yvetot",
    }


@pytest.fixture
def transactions() -> list[dict[str, Any]]:
    return [
        tx("T1", "GH-482-KL", "2026-11-03T08:00:00+01:00", 45.0),  # normal
        tx("T2", "GH-482-KL", "2026-11-20T08:00:00+01:00", 66.0),  # 66 L > 60 L x 1,05
        tx("T3", "HB-105-MN", "2026-11-06T10:00:00+01:00", 35.0, "diesel"),  # véhicule essence
        tx("T4", "GZ-664-PA", "2026-11-14T10:05:00+01:00", 38.0, "essence"),
        tx("T5", "GZ-664-PA", "2026-11-14T11:20:00+01:00", 35.0, "essence"),  # 75 min après T4
        tx("T6", "FS-908-TD", "2026-11-16T15:00:00+01:00", 30.0, "essence"),  # véhicule électrique
        tx("T7", "ZZ-999-ZZ", "2026-11-19T19:30:00+01:00", 52.0),  # hors flotte
        *[tx(f"E{i}", "EK-730-RZ", f"2026-11-{2 + 6 * i:02d}T07:00:00+01:00", 66.0) for i in range(5)],  # 330 L
    ]


@pytest.fixture
def readings() -> list[dict[str, Any]]:
    return [
        {"plate": "GH-482-KL", "readingKm": 46_200, "readAt": "2026-11-01T00:00:00+01:00"},
        {"plate": "GH-482-KL", "readingKm": 47_950, "readAt": "2026-11-28T00:00:00+01:00"},
        {"plate": "EK-730-RZ", "readingKm": 130_100, "readAt": "2026-11-01T00:00:00+01:00"},
        {"plate": "EK-730-RZ", "readingKm": 132_200, "readAt": "2026-11-28T00:00:00+01:00"},
    ]
