import type { FastifyPluginAsync } from 'fastify';
import type { RouteOptions } from '../../context.js';
import { HttpError, unauthorized } from '../../lib/errors.js';
import { verifySignature } from '../../lib/hmac.js';
import { FUEL_PROVIDER } from '../fuel/fuel.service.js';

export const SIGNATURE_HEADER = 'x-carbucard-signature';

/**
 * Réception des webhooks du fournisseur de cartes carburant.
 * 1. Vérifie la signature HMAC sur le corps brut (avant tout parsing JSON).
 * 2. Journalise l'événement : la contrainte UNIQUE (fournisseur, id) absorbe les renvois.
 * 3. Répond 202 tout de suite et délègue le traitement à la file : le fournisseur n'attend pas.
 */
export const inboundWebhookRoutes: FastifyPluginAsync<RouteOptions> = async (app, { ctx }) => {
  // Dans ce plugin uniquement : le corps JSON est gardé en Buffer pour vérifier la signature octet par octet.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.post(
    '/webhooks/fuel-cards',
    {
      bodyLimit: 64 * 1024,
      schema: {
        tags: ['Webhooks entrants'],
        summary: 'Transactions carburant envoyées par le fournisseur (signées en HMAC-SHA256)',
        hide: false,
      },
    },
    async (request, reply) => {
      const raw = request.body as Buffer;
      const signature = request.headers[SIGNATURE_HEADER] as string | undefined;
      if (!verifySignature(signature, raw, ctx.fuelWebhookSecret)) {
        throw unauthorized('Signature du webhook invalide ou expirée.');
      }

      let event: { id?: unknown; type?: unknown };
      try {
        event = JSON.parse(raw.toString('utf8'));
      } catch {
        throw new HttpError(400, 'Requête invalide', 'Le corps n’est pas un JSON valide.');
      }
      if (typeof event.id !== 'string' || typeof event.type !== 'string') {
        throw new HttpError(400, 'Requête invalide', 'Les champs "id" et "type" sont obligatoires.');
      }

      const { rows } = await ctx.pool.query<{ id: number }>(
        `INSERT INTO inbound_events (provider, event_id, event_type, payload)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (provider, event_id) DO NOTHING
         RETURNING id`,
        [FUEL_PROVIDER, event.id, event.type, event],
      );
      if (!rows[0]) {
        // Déjà reçu : on confirme sans retraiter, pour que le fournisseur arrête de renvoyer.
        return reply.status(200).send({ received: true, duplicate: true });
      }
      await ctx.queue.add('process-inbound-event', { inboundEventId: rows[0].id });
      return reply.status(202).send({ received: true, duplicate: false });
    },
  );
};
