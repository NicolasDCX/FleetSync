import type pg from 'pg';
import type { Cache } from '../lib/cache.js';
import type { JobHandlers, JobQueue } from '../lib/queue.js';
import { createReminderJob } from '../modules/alerts/alerts.js';
import { createInboundEventProcessor } from '../modules/fuel/fuel.service.js';
import { applyAutomaticTriage, getIncident } from '../modules/incidents/incidents.repo.js';
import type { IncidentTriager } from '../modules/incidents/triage.js';
import { createWebhookDeliverer, type FetchLike } from '../modules/webhooks/delivery.js';
import { publishEvent } from '../modules/webhooks/events.js';

export interface JobDeps {
  pool: pg.Pool;
  queue: JobQueue;
  cache: Cache;
  triager: IncidentTriager;
  fetchImpl?: FetchLike;
}

/** Associe chaque tâche à son traitement. Utilisé par le worker BullMQ et par la file en mémoire. */
export function createJobHandlers({ pool, queue, cache, triager, fetchImpl = fetch }: JobDeps): JobHandlers {
  return {
    'process-inbound-event': createInboundEventProcessor(pool, queue),
    'deliver-webhook': createWebhookDeliverer(pool, fetchImpl),
    'daily-reminders': async (data, ctx) => {
      await createReminderJob(pool, queue)(data, ctx);
      await cache.delete('dashboard');
    },
    'triage-incident': async ({ incidentId }) => {
      const incident = await getIncident(pool, incidentId);
      // Déjà trié, ou qualifié par un gestionnaire entre-temps : rien à faire.
      if (!incident || incident.triageSource !== null) return;
      const result = await triager.triage(incident.description);
      if (await applyAutomaticTriage(pool, incidentId, result)) {
        await publishEvent(pool, queue, 'incident.triaged', {
          incidentId,
          vehiclePlate: incident.vehiclePlate,
          category: result.category,
          severity: result.severity,
          vehicleImmobilized: result.vehicle_immobilized,
          source: result.source,
        });
        await cache.delete('dashboard');
      }
    },
  };
}
