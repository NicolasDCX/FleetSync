import type {
  AlertKind,
  AnomalyKind,
  FuelType,
  IncidentCategory,
  IncidentStatus,
  Severity,
  VehicleStatus,
} from './types';

const dateFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const euroFormat = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const numberFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat('fr-FR', { month: 'short' });

/** Les dates seules (« 2026-12-28 ») sont lues en heure locale, sinon elles changeraient de jour selon le fuseau. */
function toDate(value: string): Date {
  return new Date(value.length === 10 ? `${value}T00:00:00` : value);
}

export const formatDate = (value: string | null | undefined) => (value ? dateFormat.format(toDate(value)) : '—');
export const formatDateTime = (value: string | null | undefined) => (value ? dateTimeFormat.format(toDate(value)) : '—');
export const formatEuros = (value: number | null | undefined) => (value == null ? '—' : euroFormat.format(value));
export const formatKm = (value: number | null | undefined) => (value == null ? '—' : `${numberFormat.format(value)} km`);
export const formatLiters = (value: number | null | undefined) => (value == null ? '—' : `${numberFormat.format(value)} L`);
export const formatNumber = (value: number) => numberFormat.format(value);

/** « 2026-11 » → « nov. » */
export const formatMonth = (month: string) => monthFormat.format(toDate(`${month}-01`));

export function dueLabel(daysLeft: number | null | undefined): string {
  if (daysLeft == null) return 'Aucune échéance';
  if (daysLeft < -1) return `En retard de ${-daysLeft} jours`;
  if (daysLeft === -1) return 'En retard d’un jour';
  if (daysLeft === 0) return 'Aujourd’hui';
  if (daysLeft === 1) return 'Demain';
  return `Dans ${daysLeft} jours`;
}

export type Tone = 'danger' | 'warning' | 'success' | 'neutral' | 'info';

export function dueTone(daysLeft: number | null | undefined): Tone {
  if (daysLeft == null) return 'neutral';
  if (daysLeft < 0) return 'danger';
  if (daysLeft <= 15) return 'warning';
  return 'neutral';
}

/** Saisie libre (« gh482kl », « GH 482 KL ») → format SIV « GH-482-KL ». */
export function normalizePlate(input: string): string {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = /^([A-Z]{2})(\d{3})([A-Z]{2})$/.exec(compact);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : input.trim().toUpperCase();
}

export const FUEL_LABELS: Record<FuelType, string> = {
  diesel: 'Diesel',
  essence: 'Essence',
  hybride: 'Hybride',
  electrique: 'Électrique',
};

export const VEHICLE_STATUS: Record<VehicleStatus, { label: string; tone: Tone }> = {
  active: { label: 'En service', tone: 'success' },
  maintenance: { label: 'En atelier', tone: 'warning' },
  retired: { label: 'Réformé', tone: 'neutral' },
};

export const INCIDENT_STATUS: Record<IncidentStatus, { label: string; tone: Tone }> = {
  new: { label: 'Nouveau', tone: 'info' },
  triaged: { label: 'À traiter', tone: 'warning' },
  in_progress: { label: 'En cours', tone: 'info' },
  closed: { label: 'Clos', tone: 'neutral' },
};

export const CATEGORY_LABELS: Record<IncidentCategory, string> = {
  accident: 'Accident',
  bris_de_glace: 'Bris de glace',
  panne: 'Panne',
  pneumatique: 'Pneumatique',
  vol_vandalisme: 'Vol / vandalisme',
  autre: 'Autre',
};

export const SEVERITY: Record<Severity, { label: string; tone: Tone }> = {
  faible: { label: 'Faible', tone: 'neutral' },
  moyenne: { label: 'Moyenne', tone: 'warning' },
  elevee: { label: 'Élevée', tone: 'danger' },
};

export const TRIAGE_SOURCE_LABELS = { ia: 'Tri par IA', regles: 'Tri par règles', gestionnaire: 'Validé par un gestionnaire' };

export const ANOMALY_LABELS: Record<AnomalyKind, { label: string; hint: string }> = {
  plaque_inconnue: { label: 'Plaque inconnue', hint: 'Carte utilisée pour un véhicule absent de la flotte.' },
  depassement_reservoir: { label: 'Dépassement du réservoir', hint: 'Plus de litres que le réservoir ne peut contenir.' },
  mauvais_carburant: { label: 'Mauvais carburant', hint: 'Produit incompatible avec la motorisation.' },
  pleins_rapproches: { label: 'Pleins rapprochés', hint: 'Deux pleins du même véhicule en moins de 3 heures.' },
  surconsommation: { label: 'Surconsommation', hint: 'Consommation du mois au-dessus du seuil.' },
};

export const ALERT_LABELS: Record<AlertKind, string> = {
  entretien: 'Entretien',
  controle_technique: 'Contrôle technique',
};

export const EVENT_LABELS: Record<string, string> = {
  'fuel_transaction.created': 'Nouvelle transaction carburant',
  'fuel_transactions.imported': 'Import d’un export carburant',
  'incident.created': 'Sinistre déclaré',
  'incident.triaged': 'Sinistre trié',
  'vehicle.maintenance_due': 'Échéance à venir',
  'anomalies.detected': 'Anomalies détectées',
  ping: 'Test',
};

const DETAIL_LABELS: Record<string, (v: unknown) => string> = {
  litres: (v) => `${formatLiters(Number(v))} achetés`,
  capaciteReservoirL: (v) => `réservoir de ${formatLiters(Number(v))}`,
  produit: (v) => `produit : ${String(v)}`,
  motorisation: (v) => `motorisation : ${FUEL_LABELS[v as FuelType] ?? String(v)}`,
  minutesDepuisPrecedent: (v) => `${String(v)} min après le plein précédent`,
  kmParcourus: (v) => `${formatKm(Number(v))} parcourus`,
  litresAux100: (v) => `${formatNumber(Number(v))} L/100 km`,
  seuil: (v) => `seuil ${formatNumber(Number(v))} L/100 km`,
};

/**
 * Détails d'une anomalie (calculés par le rapprochement Python) en une phrase lisible.
 * L'ordre suit DETAIL_LABELS : PostgreSQL ne conserve pas l'ordre des clés d'un jsonb.
 */
export function describeAnomalyDetails(details: Record<string, unknown>): string {
  return Object.entries(DETAIL_LABELS)
    .filter(([key]) => details[key] != null)
    .map(([key, label]) => label(details[key]))
    .join(' · ');
}
