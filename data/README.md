# fleetsync-data

Traitements de données de FleetSync, en Python avec DuckDB. Ils parlent à l'API par son API d'intégration,
authentifiés en OAuth2 « client credentials » (compte de service `fleetsync-data` dans Keycloak).

| Commande | Ce qu'elle remplace |
| --- | --- |
| `fleetsync-data import-csv export.csv` | La ressaisie de l'export mensuel du fournisseur de cartes carburant. Le fichier est lu et normalisé par DuckDB ; les lignes illisibles sont listées avec leur motif au lieu de bloquer l'import ; l'envoi est idempotent (rejouer le même fichier ne crée aucun doublon). |
| `fleetsync-data reconcile --month 2026-11` | Le rapprochement manuel transactions / véhicules / kilométrages. Chaque règle est une requête SQL (`fleetsync_data/reconcile.py`) ; les anomalies sont envoyées à l'API, qui prévient les gestionnaires et les systèmes abonnés par webhook. Produit aussi le rapport mensuel en CSV (pour Excel) et en Parquet (pour un outil de BI). |

Règles de rapprochement : plaque inconnue de la flotte, plein supérieur à la capacité du réservoir,
carburant incompatible avec la motorisation, deux pleins à moins de 3 h, consommation au-dessus de 12 L/100 km
sur la période. Les seuils sont paramétrables (`Thresholds`).

## Développement

```powershell
uv sync
uv run pytest
uv run ruff check .
uv run fleetsync-data import-csv samples/carbucard_export_2026-11.csv --dry-run
```

Variables d'environnement : `FLEETSYNC_API_URL`, `OIDC_TOKEN_URL`, `FLEETSYNC_CLIENT_ID`, `FLEETSYNC_CLIENT_SECRET`
(voir `.env.example` à la racine du dépôt).
