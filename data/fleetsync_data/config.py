"""Configuration lue dans les variables d'environnement."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    api_url: str
    token_url: str
    client_id: str
    client_secret: str

    @classmethod
    def from_env(cls) -> Settings:
        secret = os.environ.get("FLEETSYNC_CLIENT_SECRET")
        if not secret:
            raise SystemExit("FLEETSYNC_CLIENT_SECRET est obligatoire (secret du client OAuth2 « fleetsync-data »).")
        return cls(
            api_url=os.environ.get("FLEETSYNC_API_URL", "http://localhost:3000").rstrip("/"),
            token_url=os.environ.get(
                "OIDC_TOKEN_URL", "http://localhost:8080/realms/fleetsync/protocol/openid-connect/token"
            ),
            client_id=os.environ.get("FLEETSYNC_CLIENT_ID", "fleetsync-data"),
            client_secret=secret,
        )
