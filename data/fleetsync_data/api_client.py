"""Client de l'API d'intégration FleetSync, authentifié en OAuth2 « client credentials »."""

from __future__ import annotations

import logging
import time
from collections.abc import Iterator
from datetime import datetime
from typing import Any

import httpx

from .config import Settings

log = logging.getLogger(__name__)

# Marge avant l'expiration du jeton : on le renouvelle un peu avant qu'il ne soit refusé.
TOKEN_EXPIRY_MARGIN_S = 30


class ApiError(RuntimeError):
    """Erreur renvoyée par l'API, avec le détail du format Problem Details quand il existe."""


class FleetSyncClient:
    def __init__(self, settings: Settings, http: httpx.Client | None = None) -> None:
        self._settings = settings
        self._http = http or httpx.Client(timeout=30.0)
        self._token: str | None = None
        self._token_expires_at = 0.0

    def __enter__(self) -> FleetSyncClient:
        return self

    def __exit__(self, *_exc: object) -> None:
        self._http.close()

    # --- Authentification -------------------------------------------------------------------

    def _access_token(self, *, force_refresh: bool = False) -> str:
        """Jeton du compte de service, demandé au fournisseur OIDC puis gardé jusqu'à son expiration."""
        if not force_refresh and self._token and time.monotonic() < self._token_expires_at:
            return self._token
        response = self._http.post(
            self._settings.token_url,
            data={
                "grant_type": "client_credentials",
                "client_id": self._settings.client_id,
                "client_secret": self._settings.client_secret,
            },
        )
        if response.status_code != 200:
            raise ApiError(f"Authentification refusée par le fournisseur OIDC ({response.status_code}).")
        payload = response.json()
        self._token = payload["access_token"]
        self._token_expires_at = time.monotonic() + int(payload.get("expires_in", 60)) - TOKEN_EXPIRY_MARGIN_S
        return self._token

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        url = f"{self._settings.api_url}{path}"
        response = self._send(method, url, self._access_token(), **kwargs)
        if response.status_code == 401:
            # Jeton révoqué ou clés tournées côté fournisseur : un seul nouvel essai avec un jeton neuf.
            response = self._send(method, url, self._access_token(force_refresh=True), **kwargs)
        if response.is_error:
            detail = response.json().get("detail") if "json" in response.headers.get("content-type", "") else None
            raise ApiError(f"{method} {path} : HTTP {response.status_code} {detail or response.reason_phrase}")
        return response.json()

    def _send(self, method: str, url: str, token: str, **kwargs: Any) -> httpx.Response:
        return self._http.request(method, url, headers={"Authorization": f"Bearer {token}"}, **kwargs)

    # --- Lecture ----------------------------------------------------------------------------

    def vehicles(self) -> list[dict[str, Any]]:
        return self._request("GET", "/api/integration/vehicles")

    def fuel_transactions(self, start: datetime, end: datetime) -> list[dict[str, Any]]:
        return self._request("GET", "/api/integration/fuel-transactions", params=_period(start, end))

    def mileage_readings(self, start: datetime, end: datetime) -> list[dict[str, Any]]:
        return self._request("GET", "/api/integration/mileage-readings", params=_period(start, end))

    # --- Écriture (idempotente côté API) ----------------------------------------------------

    def import_transactions(self, items: list[dict[str, Any]], batch_size: int = 500) -> dict[str, int]:
        return self._post_in_batches("/api/integration/fuel-transactions/bulk", items, batch_size)

    def push_anomalies(self, items: list[dict[str, Any]], batch_size: int = 500) -> dict[str, int]:
        return self._post_in_batches("/api/integration/anomalies/bulk", items, batch_size)

    def _post_in_batches(self, path: str, items: list[dict[str, Any]], batch_size: int) -> dict[str, int]:
        totals = {"received": 0, "inserted": 0, "skipped": 0}
        for batch in _chunks(items, batch_size):
            result = self._request("POST", path, json={"items": batch})
            for key in totals:
                totals[key] += result[key]
            log.debug("%s : lot de %d envoyé", path, len(batch))
        return totals


def _period(start: datetime, end: datetime) -> dict[str, str]:
    return {"from": start.isoformat(), "to": end.isoformat()}


def _chunks(items: list[dict[str, Any]], size: int) -> Iterator[list[dict[str, Any]]]:
    for i in range(0, len(items), size):
        yield items[i : i + size]
