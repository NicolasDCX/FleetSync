import { Queue, Worker, type Job } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';

/** Les tâches asynchrones et leurs données. Le typage relie chaque nom à sa charge utile. */
export interface JobPayloads {
  'process-inbound-event': { inboundEventId: number };
  'deliver-webhook': { deliveryId: number };
  'triage-incident': { incidentId: string };
  'daily-reminders': { horizonDays: number };
}
export type JobName = keyof JobPayloads;

export interface JobContext {
  attempt: number;
  maxAttempts: number;
}
export type JobHandler<N extends JobName> = (data: JobPayloads[N], ctx: JobContext) => Promise<void>;
export type JobHandlers = { [N in JobName]: JobHandler<N> };

export interface JobQueue {
  add<N extends JobName>(name: N, data: JobPayloads[N]): Promise<void>;
  close(): Promise<void>;
}

/** Nouvelles tentatives par type de tâche, avec un délai exponentiel (10 s, 20 s, 40 s...). */
export const RETRY_POLICY: Record<JobName, { attempts: number; backoffMs: number }> = {
  'process-inbound-event': { attempts: 3, backoffMs: 5_000 },
  'deliver-webhook': { attempts: 6, backoffMs: 10_000 },
  'triage-incident': { attempts: 3, backoffMs: 15_000 },
  'daily-reminders': { attempts: 2, backoffMs: 60_000 },
};

export const QUEUE_NAME = 'fleetsync';

/** File Redis (BullMQ) : les tâches survivent à un redémarrage et sont traitées par le worker. */
export class BullMqQueue implements JobQueue {
  readonly queue: Queue;

  constructor(redisUrl: string) {
    this.queue = new Queue(QUEUE_NAME, { connection: { url: redisUrl } });
  }

  async add<N extends JobName>(name: N, data: JobPayloads[N]): Promise<void> {
    const { attempts, backoffMs } = RETRY_POLICY[name];
    await this.queue.add(name, data, {
      attempts,
      backoff: { type: 'exponential', delay: backoffMs },
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  }

  /** Rappels d'échéances chaque matin à 7 h (heure de Paris). Idempotent : remplace la planification existante. */
  async scheduleRecurringJobs(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'daily-reminders',
      { pattern: '0 7 * * *', tz: 'Europe/Paris' },
      { name: 'daily-reminders', data: { horizonDays: 30 } },
    );
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export function startWorker(redisUrl: string, handlers: JobHandlers, logger: FastifyBaseLogger): Worker {
  const worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      const name = job.name as JobName;
      const handler = handlers[name] as JobHandler<JobName> | undefined;
      if (!handler) throw new Error(`Tâche inconnue : ${job.name}`);
      await handler(job.data as JobPayloads[JobName], {
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
      });
    },
    { connection: { url: redisUrl }, concurrency: 5 },
  );
  worker.on('failed', (job, err) =>
    logger.warn({ job: job?.name, id: job?.id, attempt: job?.attemptsMade, err: err.message }, 'Tâche en échec'),
  );
  return worker;
}

/**
 * File exécutée dans le processus de l'API : tests et développement sans Redis.
 * Une seule tentative ; une erreur est journalisée sans interrompre la requête HTTP.
 */
export class InlineQueue implements JobQueue {
  private handlers?: JobHandlers;

  constructor(private readonly logger: Pick<FastifyBaseLogger, 'error'>) {}

  /** Les gestionnaires ont eux-mêmes besoin de la file (une tâche peut en créer d'autres) : on les relie après coup. */
  bind(handlers: JobHandlers): void {
    this.handlers = handlers;
  }

  async add<N extends JobName>(name: N, data: JobPayloads[N]): Promise<void> {
    if (!this.handlers) throw new Error('InlineQueue : aucun gestionnaire relié.');
    try {
      await this.handlers[name](data, { attempt: 1, maxAttempts: 1 });
    } catch (err) {
      this.logger.error({ err, job: name }, 'Tâche en échec');
    }
  }

  async close(): Promise<void> {}
}
