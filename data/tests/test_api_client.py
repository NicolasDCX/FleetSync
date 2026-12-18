from datetime import UTC, datetime

import httpx
import pytest
import respx

from fleetsync_data.api_client import ApiError, FleetSyncClient
from fleetsync_data.config import Settings

SETTINGS = Settings(
    api_url="http://api.test",
    token_url="http://sso.test/realms/fleetsync/protocol/openid-connect/token",
    client_id="fleetsync-data",
    client_secret="secret-de-test",
)


@pytest.fixture
def api():
    with respx.mock(assert_all_called=False) as mock:
        mock.post(SETTINGS.token_url).mock(
            side_effect=[
                httpx.Response(200, json={"access_token": "jeton-1", "expires_in": 300}),
                httpx.Response(200, json={"access_token": "jeton-2", "expires_in": 300}),
            ]
        )
        yield mock


def test_obtient_un_jeton_client_credentials_et_le_reutilise(api) -> None:
    route = api.get("http://api.test/api/integration/vehicles").mock(return_value=httpx.Response(200, json=[]))

    with FleetSyncClient(SETTINGS) as client:
        client.vehicles()
        client.vehicles()

    token_request = api.calls[0].request
    assert b"grant_type=client_credentials" in token_request.content
    assert b"client_id=fleetsync-data" in token_request.content
    assert route.call_count == 2
    assert all(call.request.headers["Authorization"] == "Bearer jeton-1" for call in route.calls)
    assert sum(1 for call in api.calls if call.request.url.host == "sso.test") == 1


def test_redemande_un_jeton_apres_un_401(api) -> None:
    api.get("http://api.test/api/integration/vehicles").mock(
        side_effect=[httpx.Response(401), httpx.Response(200, json=[{"plate": "GH-482-KL"}])]
    )
    with FleetSyncClient(SETTINGS) as client:
        assert client.vehicles() == [{"plate": "GH-482-KL"}]
    assert api.calls[-1].request.headers["Authorization"] == "Bearer jeton-2"


def test_envoie_les_imports_par_lots_et_cumule_les_compteurs(api) -> None:
    route = api.post("http://api.test/api/integration/fuel-transactions/bulk").mock(
        side_effect=lambda request: httpx.Response(
            200,
            json={"received": 2, "inserted": 1, "skipped": 1}
            if b'"T3"' not in request.content
            else {"received": 1, "inserted": 1, "skipped": 0},
        )
    )
    items = [{"externalId": f"T{i}"} for i in range(1, 4)]
    with FleetSyncClient(SETTINGS) as client:
        totals = client.import_transactions(items, batch_size=2)
    assert route.call_count == 2
    assert totals == {"received": 3, "inserted": 2, "skipped": 1}


def test_transmet_la_periode_en_iso_8601(api) -> None:
    route = api.get("http://api.test/api/integration/fuel-transactions").mock(return_value=httpx.Response(200, json=[]))
    with FleetSyncClient(SETTINGS) as client:
        client.fuel_transactions(datetime(2026, 11, 1, tzinfo=UTC), datetime(2026, 12, 1, tzinfo=UTC))
    assert dict(route.calls[0].request.url.params) == {
        "from": "2026-11-01T00:00:00+00:00",
        "to": "2026-12-01T00:00:00+00:00",
    }


def test_remonte_le_detail_problem_details(api) -> None:
    api.get("http://api.test/api/integration/vehicles").mock(
        return_value=httpx.Response(
            403,
            json={"title": "Accès refusé", "detail": "Rôle integration requis."},
            headers={"content-type": "application/problem+json"},
        )
    )
    with FleetSyncClient(SETTINGS) as client, pytest.raises(ApiError, match="Rôle integration requis"):
        client.vehicles()


def test_signale_un_secret_refuse(api) -> None:
    api.post(SETTINGS.token_url).mock(return_value=httpx.Response(401, json={"error": "invalid_client"}))
    with FleetSyncClient(SETTINGS) as client, pytest.raises(ApiError, match="Authentification refusée"):
        client.vehicles()
