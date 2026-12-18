import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

/** Erreur métier traduite en réponse HTTP au format Problem Details (RFC 9457). */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly title: string,
    readonly detail?: string,
  ) {
    super(detail ?? title);
  }
}

export const badRequest = (detail: string) => new HttpError(400, 'Requête invalide', detail);
export const unauthorized = (detail = 'Jeton d’accès manquant ou invalide.') =>
  new HttpError(401, 'Authentification requise', detail);
export const forbidden = (detail = 'Vous n’avez pas les droits nécessaires.') => new HttpError(403, 'Accès refusé', detail);
export const notFound = (what: string) => new HttpError(404, 'Ressource introuvable', `${what} introuvable.`);
export const unprocessable = (detail: string) => new HttpError(422, 'Règle métier non respectée', detail);

// Codes d'erreur PostgreSQL utiles (https://www.postgresql.org/docs/current/errcodes-appendix.html).
const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';
const PG_CHECK_VIOLATION = '23514';
const PG_INVALID_TEXT = '22P02';

interface PgError extends Error {
  code?: string;
  constraint?: string;
}

function problem(reply: FastifyReply, request: FastifyRequest, status: number, title: string, extra: object = {}) {
  return reply
    .status(status)
    .type('application/problem+json')
    .send({ type: 'about:blank', title, status, instance: request.url, ...extra });
}

/** Messages lisibles pour les contraintes que l'utilisateur peut déclencher ; les autres restent génériques. */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  vehicles_plate_key: 'Un véhicule avec cette immatriculation existe déjà.',
  vehicles_assigned_driver_id_key: 'Ce conducteur a déjà un véhicule attribué : retirez-le d’abord de l’autre véhicule.',
  vehicles_assigned_driver_id_fkey: 'Conducteur inconnu.',
  vehicles_client_id_fkey: 'Entreprise cliente inconnue.',
  tank_matches_fuel: 'La capacité du réservoir doit être renseignée pour un véhicule thermique ou hybride, et vide pour un électrique.',
  clients_name_key: 'Une entreprise cliente porte déjà ce nom.',
  drivers_email_key: 'Un conducteur utilise déjà cette adresse e-mail.',
};

const constraintMessage = (error: PgError, fallback: string) =>
  (error.constraint && CONSTRAINT_MESSAGES[error.constraint]) ?? fallback;

export function errorHandler(error: FastifyError | HttpError | PgError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof HttpError) {
    if (error.statusCode === 401) reply.header('WWW-Authenticate', 'Bearer');
    return problem(reply, request, error.statusCode, error.title, { detail: error.detail });
  }
  if ('validation' in error && error.validation) {
    return problem(reply, request, 400, 'Requête invalide', {
      detail: 'Certains champs sont invalides.',
      errors: error.validation.map((v) => ({ field: v.instancePath || v.params?.missingProperty, message: v.message })),
    });
  }
  const pgError = error as PgError;
  switch (pgError.code) {
    case PG_UNIQUE_VIOLATION:
      return problem(reply, request, 409, 'Conflit', {
        detail: constraintMessage(pgError, 'Cette valeur est déjà utilisée.'),
      });
    case PG_FOREIGN_KEY_VIOLATION:
      return problem(reply, request, 422, 'Référence inconnue', {
        detail: constraintMessage(pgError, 'Un élément référencé n’existe pas.'),
      });
    case PG_CHECK_VIOLATION:
      return problem(reply, request, 422, 'Règle métier non respectée', {
        detail: constraintMessage(pgError, 'Une valeur ne respecte pas les règles de gestion.'),
      });
    case PG_INVALID_TEXT:
      return problem(reply, request, 400, 'Requête invalide', { detail: 'Format de valeur invalide.' });
  }
  const status = (error as FastifyError).statusCode;
  if (status && status < 500) {
    return problem(reply, request, status, error.message);
  }
  request.log.error({ err: error }, 'Erreur non gérée');
  return problem(reply, request, 500, 'Erreur interne', { detail: 'Une erreur inattendue est survenue.' });
}
