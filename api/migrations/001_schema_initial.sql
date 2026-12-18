-- FleetSync : schéma initial.
-- Conventions : snake_case, clés UUID pour les entités métier exposées dans l'API,
-- identifiants séquentiels (bigint identity) pour les journaux et les volumes importants.

CREATE TYPE fuel_type AS ENUM ('diesel', 'essence', 'hybride', 'electrique');
CREATE TYPE vehicle_status AS ENUM ('active', 'maintenance', 'retired');
CREATE TYPE incident_status AS ENUM ('new', 'triaged', 'in_progress', 'closed');

-- Entreprises clientes dont la flotte est gérée.
CREATE TABLE clients (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Conducteurs. oidc_subject relie le conducteur à son compte Keycloak (claim "sub").
CREATE TABLE drivers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients (id),
  full_name     text NOT NULL,
  email         text NOT NULL UNIQUE,
  oidc_subject  text UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vehicles (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id           uuid NOT NULL REFERENCES clients (id),
  -- Immatriculation au format SIV (AB-123-CD), normalisée en majuscules.
  plate               text NOT NULL UNIQUE CHECK (plate ~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$'),
  make                text NOT NULL,
  model               text NOT NULL,
  fuel_type           fuel_type NOT NULL,
  -- Capacité du réservoir en litres ; NULL pour un véhicule électrique.
  tank_capacity_l     numeric(5, 1) CHECK (tank_capacity_l > 0),
  odometer_km         integer NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  status              vehicle_status NOT NULL DEFAULT 'active',
  next_service_at     date,
  next_inspection_at  date,
  -- Un conducteur n'a qu'un véhicule attribué à la fois.
  assigned_driver_id  uuid UNIQUE REFERENCES drivers (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tank_matches_fuel CHECK ((fuel_type = 'electrique') = (tank_capacity_l IS NULL))
);
CREATE INDEX vehicles_client_status_idx ON vehicles (client_id, status);

CREATE TABLE mileage_readings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vehicle_id  uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  driver_id   uuid REFERENCES drivers (id) ON DELETE SET NULL,
  reading_km  integer NOT NULL CHECK (reading_km >= 0),
  source      text NOT NULL CHECK (source IN ('driver', 'telematics', 'import')),
  read_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mileage_readings_vehicle_date_idx ON mileage_readings (vehicle_id, read_at DESC);

-- Transactions des cartes carburant (reçues par webhook ou importées depuis un export CSV).
CREATE TABLE fuel_transactions (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Identifiant chez le fournisseur : garantit l'idempotence des imports.
  external_id  text NOT NULL UNIQUE,
  -- NULL quand la plaque est inconnue : la transaction est gardée et signalée en anomalie.
  vehicle_id   uuid REFERENCES vehicles (id) ON DELETE SET NULL,
  plate        text NOT NULL,
  card_last4   text NOT NULL CHECK (card_last4 ~ '^[0-9]{4}$'),
  occurred_at  timestamptz NOT NULL,
  liters       numeric(6, 2) NOT NULL CHECK (liters > 0),
  amount_eur   numeric(8, 2) NOT NULL CHECK (amount_eur >= 0),
  product      text NOT NULL CHECK (product IN ('diesel', 'essence')),
  station      text,
  source       text NOT NULL CHECK (source IN ('webhook', 'csv')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fuel_transactions_vehicle_date_idx ON fuel_transactions (vehicle_id, occurred_at);
CREATE INDEX fuel_transactions_date_idx ON fuel_transactions (occurred_at);

-- Sinistres déclarés par les conducteurs, triés par l'IA ou par des règles, validés par un gestionnaire.
CREATE TABLE incidents (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id           uuid NOT NULL REFERENCES vehicles (id),
  driver_id            uuid REFERENCES drivers (id) ON DELETE SET NULL,
  occurred_at          timestamptz NOT NULL,
  description          text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 4000),
  status               incident_status NOT NULL DEFAULT 'new',
  category             text CHECK (category IN ('accident', 'bris_de_glace', 'panne', 'pneumatique', 'vol_vandalisme', 'autre')),
  severity             text CHECK (severity IN ('faible', 'moyenne', 'elevee')),
  vehicle_immobilized  boolean,
  summary              text,
  triage_source        text CHECK (triage_source IN ('ia', 'regles', 'gestionnaire')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incidents_status_idx ON incidents (status, created_at DESC);

-- Anomalies détectées par le rapprochement Python/DuckDB.
CREATE TABLE anomalies (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Empreinte calculée par le job : relancer le rapprochement ne crée pas de doublon.
  fingerprint          text NOT NULL UNIQUE,
  kind                 text NOT NULL CHECK (kind IN (
                         'plaque_inconnue', 'depassement_reservoir', 'mauvais_carburant',
                         'pleins_rapproches', 'surconsommation')),
  vehicle_id           uuid REFERENCES vehicles (id) ON DELETE CASCADE,
  fuel_transaction_id  bigint REFERENCES fuel_transactions (id) ON DELETE CASCADE,
  details              jsonb NOT NULL DEFAULT '{}'::jsonb,
  detected_at          timestamptz NOT NULL DEFAULT now(),
  resolved_at          timestamptz,
  resolution_note      text
);
CREATE INDEX anomalies_open_idx ON anomalies (detected_at DESC) WHERE resolved_at IS NULL;

-- Échéances d'entretien et de contrôle technique, créées par le job planifié quotidien.
CREATE TABLE alerts (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vehicle_id       uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('entretien', 'controle_technique')),
  due_date         date NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  acknowledged_at  timestamptz,
  UNIQUE (vehicle_id, kind, due_date)
);

-- Journal des webhooks entrants : la contrainte UNIQUE rend la réception idempotente.
CREATE TABLE inbound_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider      text NOT NULL,
  event_id      text NOT NULL,
  event_type    text NOT NULL,
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
  error         text,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  UNIQUE (provider, event_id)
);

-- Abonnements aux webhooks sortants (ERP, outil de facturation, client...).
CREATE TABLE webhook_subscriptions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  url          text NOT NULL CHECK (url ~ '^https?://'),
  secret       text NOT NULL,
  event_types  text[] NOT NULL CHECK (cardinality(event_types) > 0),
  description  text,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhook_deliveries (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subscription_id   uuid NOT NULL REFERENCES webhook_subscriptions (id) ON DELETE CASCADE,
  event_type        text NOT NULL,
  payload           jsonb NOT NULL,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts          integer NOT NULL DEFAULT 0,
  last_status_code  integer,
  last_error        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  delivered_at      timestamptz
);
CREATE INDEX webhook_deliveries_recent_idx ON webhook_deliveries (created_at DESC);
