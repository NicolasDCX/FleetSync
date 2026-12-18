// Formes des réponses de l'API FleetSync (voir la documentation OpenAPI sur /docs).

export type Role = 'fleet_manager' | 'driver' | 'integration';
export type VehicleStatus = 'active' | 'maintenance' | 'retired';
export type FuelType = 'diesel' | 'essence' | 'hybride' | 'electrique';
export type IncidentStatus = 'new' | 'triaged' | 'in_progress' | 'closed';
export type IncidentCategory = 'accident' | 'bris_de_glace' | 'panne' | 'pneumatique' | 'vol_vandalisme' | 'autre';
export type Severity = 'faible' | 'moyenne' | 'elevee';
export type AnomalyKind =
  | 'plaque_inconnue'
  | 'depassement_reservoir'
  | 'mauvais_carburant'
  | 'pleins_rapproches'
  | 'surconsommation';
export type AlertKind = 'entretien' | 'controle_technique';

export interface Vehicle {
  id: string;
  plate: string;
  make: string;
  model: string;
  fuelType: FuelType;
  tankCapacityL: number | null;
  odometerKm: number;
  status: VehicleStatus;
  nextServiceAt: string | null;
  nextInspectionAt: string | null;
  nextDueAt: string | null;
  daysUntilDue: number | null;
  clientId: string;
  clientName: string;
  assignedDriverId: string | null;
  driverName: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface VehicleDetail extends Vehicle {
  mileageReadings: { id: number; readingKm: number; source: string; readAt: string; driverName: string | null }[];
  fuelTransactions: {
    id: number;
    externalId: string;
    occurredAt: string;
    liters: number;
    amountEur: number;
    product: string;
    station: string | null;
    source: string;
  }[];
  openAnomalies: { id: number; kind: AnomalyKind; details: Record<string, unknown>; detectedAt: string }[];
  openAlerts: { id: number; kind: AlertKind; dueDate: string }[];
}

export interface DriverProfile {
  id: string;
  fullName: string;
  email: string;
  clientName: string;
}

export interface Me {
  subject: string;
  name?: string;
  email?: string;
  roles: Role[];
  driver: DriverProfile | null;
  vehicle: Vehicle | null;
}

export interface Incident {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  driverId: string | null;
  driverName: string | null;
  occurredAt: string;
  description: string;
  status: IncidentStatus;
  category: IncidentCategory | null;
  severity: Severity | null;
  vehicleImmobilized: boolean | null;
  summary: string | null;
  triageSource: 'ia' | 'regles' | 'gestionnaire' | null;
  createdAt: string;
}

export interface Anomaly {
  id: number;
  kind: AnomalyKind;
  details: Record<string, unknown>;
  detectedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  vehicleId: string | null;
  plate: string | null;
  transactionExternalId: string | null;
  transactionAt: string | null;
  liters: number | null;
  amountEur: number | null;
  station: string | null;
}

export interface Dashboard {
  kpis: {
    activeVehicles: number;
    inMaintenance: number;
    dueWithin30Days: number;
    fuelCostThisMonth: number;
    fuelCostLastMonth: number;
    openAnomalies: number;
    openIncidents: number;
    severeIncidents: number;
    openAlerts: number;
  };
  upcoming: {
    vehicleId: string;
    plate: string;
    make: string;
    model: string;
    kind: AlertKind;
    dueDate: string;
    daysLeft: number;
  }[];
  fuelByMonth: { month: string; amountEur: number; liters: number }[];
  generatedAt: string;
}

export interface WebhookSubscription {
  id: string;
  url: string;
  eventTypes: string[];
  description: string | null;
  active: boolean;
  createdAt: string;
  failedDeliveries: number;
}

export interface WebhookDelivery {
  id: number;
  subscriptionId: string;
  url: string;
  eventType: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}
