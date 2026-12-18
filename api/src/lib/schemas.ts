import { Type } from '@fastify/type-provider-typebox';

// Schémas TypeBox réutilisés : ils valident les requêtes (Fastify/Ajv), typent les handlers
// et alimentent la documentation OpenAPI.

export const Uuid = Type.String({ format: 'uuid' });
export const IdParams = Type.Object({ id: Uuid });
export const NumericIdParams = Type.Object({ id: Type.Integer({ minimum: 1 }) });
export const IsoDate = Type.String({ format: 'date', description: 'AAAA-MM-JJ' });

export const VehicleStatus = Type.Union([Type.Literal('active'), Type.Literal('maintenance'), Type.Literal('retired')]);
export const FuelType = Type.Union([
  Type.Literal('diesel'),
  Type.Literal('essence'),
  Type.Literal('hybride'),
  Type.Literal('electrique'),
]);
export const IncidentStatus = Type.Union([
  Type.Literal('new'),
  Type.Literal('triaged'),
  Type.Literal('in_progress'),
  Type.Literal('closed'),
]);
export const IncidentCategory = Type.Union([
  Type.Literal('accident'),
  Type.Literal('bris_de_glace'),
  Type.Literal('panne'),
  Type.Literal('pneumatique'),
  Type.Literal('vol_vandalisme'),
  Type.Literal('autre'),
]);
export const Severity = Type.Union([Type.Literal('faible'), Type.Literal('moyenne'), Type.Literal('elevee')]);

/** Immatriculation SIV, tirets facultatifs à la saisie (normalisée ensuite). */
export const Plate = Type.String({ pattern: '^[A-Za-z]{2}-?[0-9]{3}-?[A-Za-z]{2}$', examples: ['GH-482-KL'] });

export const Pagination = {
  page: Type.Integer({ minimum: 1, default: 1 }),
  pageSize: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
};

/** Normalise une immatriculation saisie librement (« gh 482kl ») au format SIV (« GH-482-KL »). */
export function normalizePlate(raw: string): string {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = /^([A-Z]{2})(\d{3})([A-Z]{2})$/.exec(compact);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : raw.trim().toUpperCase();
}

/** Échappe les jokers de LIKE pour qu'une recherche « 100% » cherche bien le caractère %. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
