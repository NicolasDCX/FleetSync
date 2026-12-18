# FleetSync

Plateforme de **gestion de flottes automobiles** pour un prestataire qui gère les véhicules de plusieurs
entreprises clientes : suivi du parc et des échéances, espace conducteur, intégration des cartes carburant,
rapprochement automatique des données et tri des sinistres par IA.

Le projet est pensé autour de trois besoins concrets : **supprimer les ressaisies**, **automatiser les rapprochements
et les reportings**, et **interconnecter les outils** (API, webhooks entrants et sortants, synchronisations).

| Brique | Stack |
| --- | --- |
| API et automatisations | Node.js 24, **TypeScript**, Fastify 5, **PostgreSQL** 18 (SQL écrit à la main), **Redis** + BullMQ |
| Interface | **Vue.js 3** (Composition API, `<script setup>`), TypeScript, Vite, Vue Router |
| Sécurité | **OAuth2 / OpenID Connect** avec Keycloak : PKCE pour le front, client credentials pour les jobs, JWT vérifiés par l'API |
| Traitements de données | **Python** 3.13, **DuckDB**, httpx |
| IA | API Claude (Anthropic), sorties structurées validées par un schéma, repli sur des règles |
| Industrialisation | **Docker** / Docker Compose, **GitLab CI** (+ miroir GitHub Actions), tests automatisés à chaque niveau |

## Fonctionnalités

**Gestionnaire de flotte**

- **Tableau de bord** : véhicules en service, échéances à 30 jours, sinistres ouverts, anomalies carburant, dépense des
  6 derniers mois. Les indicateurs sont calculés en SQL et mis en cache 60 s dans Redis.
- **Véhicules** : recherche, filtres et tri dans l'URL (une vue filtrée se partage par lien), pagination, fiche avec
  derniers pleins, relevés kilométriques, échéances et anomalies ; modification du statut, du conducteur et des dates.
- **Sinistres** : déclarés par les conducteurs, **triés automatiquement** (catégorie, gravité, véhicule immobilisé,
  résumé) puis classés du plus grave au moins grave. Une correction du gestionnaire n'est jamais écrasée par le tri automatique.
- **Anomalies carburant** : résultat du rapprochement mensuel (plaque inconnue, plein supérieur au réservoir, mauvais
  carburant, pleins rapprochés, surconsommation), à clore avec une note de vérification.
- **Intégrations** : abonnements aux webhooks sortants (secret affiché une seule fois), envoi de test, journal des livraisons.

**Conducteur** (écran pensé pour le téléphone)

- Son véhicule et sa prochaine échéance.
- **Relevé kilométrique** : contrôlé avant l'envoi et par l'API (jamais inférieur au compteur, pas de saut invraisemblable).
- **Déclaration de sinistre** : le gestionnaire est prévenu tout de suite et le tri se fait en arrière-plan.

**Automatisations**

| Avant | Avec FleetSync |
| --- | --- |
| Ressaisie des pleins depuis le portail du fournisseur de cartes carburant | **Webhook entrant** signé HMAC (idempotent), ou **import du CSV mensuel** par le job Python |
| Rapprochement manuel transactions / véhicules / kilométrages | **Job DuckDB** : une requête SQL par règle, anomalies envoyées à l'API sans doublon |
| Tableau Excel des échéances | **Tâche planifiée** chaque matin à 7 h (BullMQ) : alertes à 30 jours + webhook `vehicle.maintenance_due` |
| Lecture et classement des déclarations de sinistre | **Tri par Claude**, avec repli sur des règles si l'IA est indisponible ou désactivée |
| Reporting carburant fait à la main | **Rapport mensuel** CSV (Excel français) et Parquet (outils de BI) par véhicule |
| Ressaisie dans l'ERP ou la comptabilité du client | **Webhooks sortants** signés vers les outils du client, avec nouvelles tentatives |

## Architecture

```mermaid
flowchart LR
  subgraph Navigateur
    web["Front Vue 3<br/>gestionnaire / conducteur"]
  end
  kc["Keycloak<br/>OpenID Connect"]
  api["API Fastify<br/>TypeScript"]
  worker["Worker BullMQ<br/>tri IA, webhooks, rappels"]
  pg[(PostgreSQL)]
  redis[(Redis)]
  data["Jobs Python<br/>DuckDB"]
  fuel["Fournisseur<br/>cartes carburant"]
  erp["Outils des clients<br/>ERP, compta"]
  claude["API Claude"]

  web -- "PKCE" --> kc
  web -- "JWT" --> api
  data -- "client credentials" --> kc
  data -- "JWT, API d'intégration" --> api
  fuel -- "webhook signé HMAC" --> api
  api --> pg
  api -- "file de tâches, cache" --> redis
  redis --> worker
  worker --> pg
  worker -- "webhooks signés" --> erp
  worker --> claude
```

```
FleetSync/
├── api/            API REST, worker, migrations SQL, tests d'intégration (Vitest)
├── web/            Front Vue 3 (Vite), tests de composants (Vitest + Vue Test Utils)
├── data/           Jobs Python/DuckDB : import CSV, rapprochement, rapport (pytest)
├── infra/keycloak/ Realm Keycloak importé au démarrage (rôles, clients, comptes de démo)
├── docker-compose.yml
├── .gitlab-ci.yml  Pipeline GitLab (lint, types, tests, build, images Docker)
└── .github/        Miroir GitHub Actions
```

## Démarrage rapide (Docker)

```powershell
docker compose up --build
```

| Service | Adresse |
| --- | --- |
| Application | http://localhost:8081 |
| Documentation de l'API (OpenAPI) | http://localhost:3000/docs |
| Keycloak (administration) | http://localhost:8080 |

Comptes de démonstration (définis dans [`infra/keycloak/fleetsync-realm.json`](infra/keycloak/fleetsync-realm.json),
valables uniquement en local) :

| Compte | Mot de passe | Rôle |
| --- | --- | --- |
| `manager@demo.fr` | `demo` | Gestionnaire de flotte |
| `chauffeur@demo.fr` | `demo` | Conducteur (véhicule GH-482-KL) |

La base est remplie au premier démarrage avec deux entreprises clientes fictives, huit véhicules, six mois de pleins
(dont quelques anomalies volontaires le mois dernier) et un sinistre.

Quelques scénarios à essayer :

```powershell
# Webhook du fournisseur de cartes carburant (signé avec le secret partagé)
docker compose exec api node dist/tools/simulate-fuel-webhook.js GH-482-KL 45

# Import de l'export CSV mensuel, puis rapprochement et rapport (compte de service OAuth2)
docker compose run --rm data import-csv samples/carbucard_export_2026-11.csv
docker compose run --rm data reconcile --month 2026-11
```

Le tri des sinistres par IA s'active en renseignant `ANTHROPIC_API_KEY` dans un fichier `.env` (voir
[`.env.example`](.env.example)). Sans clé, le tri se fait par règles et l'application reste entièrement utilisable.

## Développement et tests

Chaque brique se teste sans Docker. Les tests d'intégration de l'API démarrent un **vrai PostgreSQL** embarqué
(paquet `embedded-postgres`), ou utilisent `TEST_DATABASE_URL` en CI.

```powershell
cd api;  npm ci; npm run lint; npm run typecheck; npm test     # 62 tests : unitaires + intégration HTTP/SQL
cd web;  npm ci; npm run lint; npm run typecheck; npm test     # 34 tests : client d'API, formatage, formulaires
cd data; uv sync; uv run ruff check .; uv run pytest           # 22 tests : import CSV, règles, client OAuth2, rapport
```

Ce que couvrent les tests de l'API (requêtes HTTP réelles sur l'application, base réelle) :
jetons OIDC refusés (émetteur, audience, expiration, signature altérée) et rôles insuffisants ; validation et erreurs
au format Problem Details ; recherche, filtres et pagination ; règles du kilométrage ; webhook entrant (signature,
rejeu, idempotence, données invalides) ; webhooks sortants signés et échecs de livraison ; import en masse rejouable ;
rappels d'échéances idempotents ; indicateurs et cache du tableau de bord ; tri IA et repli sur les règles
(client Claude simulé).

Pour lancer l'API et le front en local : copier `api/.env.example` en `api/.env` (PostgreSQL et Keycloak requis,
Redis facultatif), puis `npm run dev` dans `api/` et dans `web/` (http://localhost:5173, `/api` relayé vers l'API).

### Démonstration sans Docker

`npm run local` (dans `api/`) démarre une pile complète sur le poste, sans rien installer d'autre : PostgreSQL
embarqué (données gardées dans `api/.local/`, base remplie au premier lancement), un petit fournisseur OpenID Connect
de développement qui reprend les adresses de Keycloak (choix du compte de démonstration, PKCE obligatoire, compte de
service pour le job Python), puis l'API avec file de tâches et cache en mémoire. Ce fournisseur ne sert qu'au
développement : il est exclu du build et de l'image Docker.

```powershell
cd api; npm run local        # API sur http://localhost:3000, OIDC sur http://localhost:8080
cd web; npm run dev          # application sur http://localhost:5173
```

Dans un autre terminal, les mêmes scénarios que sous Docker :

```powershell
cd api; $env:FUEL_PROVIDER_WEBHOOK_SECRET = 'change-me-carbucard-dev-secret'; npm run simulate:webhook -- GH-482-KL 45
cd data; $env:FLEETSYNC_CLIENT_SECRET = 'fleetsync-data-dev-secret'
uv run fleetsync-data import-csv samples/carbucard_export_2026-11.csv
uv run fleetsync-data reconcile --month 2026-11
```

Pour repartir de zéro, arrêter `npm run local` et supprimer `api/.local/`.

## Choix techniques

- **SQL écrit à la main**, requêtes paramétrées (`$1`, `$2`…), sans ORM : CTE, `LATERAL`, `generate_series`,
  fonctions de fenêtre (`count(*) OVER ()` pour la pagination en une requête), `jsonb_to_recordset` pour les imports
  en masse, `ON CONFLICT` pour l'idempotence. Les alias en camelCase évitent une couche de conversion.
- **Contraintes en base** (format SIV des plaques, carburant cohérent avec la motorisation, unicités) : une donnée
  incohérente est refusée même si elle contourne l'API. Les erreurs PostgreSQL deviennent des réponses 409 / 422 lisibles.
- **Authentification déléguée** : l'API ne voit jamais de mot de passe. Elle vérifie la signature des JWT avec les clés
  publiques de Keycloak (JWKS, rotation gérée), l'émetteur, l'audience `fleetsync-api` et l'expiration, puis les rôles.
- **Webhooks fiables** : signature HMAC-SHA256 horodatée (protection contre le rejeu), comparaison à temps constant,
  identifiant d'événement unique (un renvoi du fournisseur ne crée pas de doublon), réponse 202 immédiate puis traitement
  dans le worker. Les livraisons sortantes sont journalisées et retentées avec un délai croissant.
- **Événements publiés après le commit** de la transaction : un abonné n'est jamais prévenu d'une donnée annulée.
- **IA encadrée** : la déclaration est transmise comme une donnée, la réponse est validée par un schéma Zod, et un
  refus ou une panne de l'API bascule sur le tri par règles. Le tri automatique ne remplace jamais une décision humaine.
- **Sans Redis**, l'API fonctionne quand même (file de tâches et cache en mémoire) : pratique en développement.
- **Front** : chargement à la demande de chaque page, états de chargement et d'erreur homogènes (avec « Réessayer »),
  filtres dans l'URL, formulaires accessibles (`aria-invalid`, messages reliés aux champs), affichage mobile.
- **Images Docker** multi-étapes, exécutées sans privilèges root ; Nginx sert le front et relaie `/api` sur la même origine.

## Pistes d'amélioration

- Tests de bout en bout (Playwright) sur l'environnement Docker complet, en CI.
- Multi-tenant strict : rattacher chaque gestionnaire à ses entreprises clientes (claim dédié + filtrage en SQL).
- Notifications (e-mail, SMS) aux conducteurs avant une échéance.
- Observabilité : métriques et traces OpenTelemetry, tableau de suivi des files BullMQ.
- Déploiement (Kubernetes ou PaaS) avec gestion des secrets et migrations automatisées.

## Méthode de travail

Projet réalisé avec l'aide d'un assistant IA (Claude Code) utilisé comme binôme de programmation. Les choix
d'architecture, le code et les tests ont été relus et discutés, pour pouvoir expliquer chaque décision.

## Licence

Code distribué sous licence MIT : voir [LICENSE](LICENSE).
