import {
  type BrowserFactory,
  type Config,
  createConverter,
  type Database,
  heartbeatRegistration,
  isMarketplaceSourceId,
  type Logger,
  type MarketplaceSourceId,
  pollSourcesFor,
  type QueueRegistration,
  REVIEW_QUEUE,
  ratesRefreshRegistration,
  readSettings,
  reconcileRegistration,
  requeueRegistration,
} from '@goodies-beacon/core';
import type { PgBoss } from 'pg-boss';
import { adapters } from './adapters.js';
import { availabilityRegistration } from './availability.js';
import { pollRegistration } from './poll.js';
import { reviewRegistration } from './review.js';

export interface WorkerDeps {
  readonly config: Config;
  readonly db: Database;
  readonly logger: Logger;
  /** Needed to send review jobs and to install the poll schedules (§6). */
  readonly boss?: PgBoss;
  readonly browser?: BrowserFactory | null;
}

/**
 * The queues a worker consumes. A worker restricted with `WORKER_SOURCES` is a sources-only worker
 * — possibly on a residential connection (§6) — so it takes its poll and availability queues and
 * nothing else; the shared queues, and the role's heartbeat, stay with the unrestricted worker.
 */
export function workerRegistrations(deps: WorkerDeps): QueueRegistration[] {
  const { config, db, logger, boss } = deps;
  const converter = createConverter(db, logger);

  const polls = pollSourcesFor(config.workerSources).map((source) =>
    pollRegistration(source, {
      db,
      config,
      logger,
      converter,
      browser: deps.browser ?? null,
      enqueueReview: enqueueReview(boss, logger),
    }),
  );

  // Checked by whichever worker polls the source, since that is the one that can reach it (P1-38).
  const availability = pollSourcesFor(config.workerSources)
    .filter(isMarketplaceSourceId)
    .flatMap((source) => {
      const adapter = adapters[source];
      if (!adapter?.checkAvailability) return [];
      const checkDeps = { db, config, logger, browser: deps.browser ?? null };
      return [availabilityRegistration(source, adapter, checkDeps)];
    });

  // A worker narrowed to particular sources is a satellite — it polls and checks its own sources
  // and nothing else, so it neither reports liveness for the whole role nor refreshes rates the
  // core already has.
  if (config.workerSources.length > 0) return [...polls, ...availability];

  return [
    ...polls,
    ...availability,
    heartbeatRegistration(db, 'worker', logger),
    ratesRefreshRegistration(db, logger, converter),
    reviewRegistration({
      db,
      config,
      logger,
      converter,
      ...(boss ? { boss } : {}),
      browser: deps.browser ?? null,
    }),
    requeueRegistration(db, enqueueReview(boss, logger), logger),
    ...scheduleRegistrations(deps),
  ];
}

/**
 * The schedule reconciler, which only the core worker runs: schedules live centrally in pg-boss
 * and a satellite consumes the jobs they create rather than installing them.
 */
function scheduleRegistrations(deps: WorkerDeps): QueueRegistration[] {
  const { db, logger, boss } = deps;
  if (!boss) {
    logger.warn('poll schedules will not be installed: no queue handle was supplied');
    return [];
  }

  return [
    reconcileRegistration({
      db,
      boss,
      logger,
      defaultInterval: async () => (await readSettings(db)).polling.defaultInterval,
      minimumInterval: (source: MarketplaceSourceId) => adapters[source]?.recommendedMinInterval,
    }),
  ];
}

/**
 * Enqueues a review job (§3). Without a queue handle the poll still stores its candidates and says
 * loudly that nothing will look at them, which is a better failure than losing them silently.
 */
function enqueueReview(boss: PgBoss | undefined, logger: Logger) {
  return async (candidateId: string): Promise<void> => {
    if (!boss) {
      logger.warn('candidate stored but not queued for review: no queue handle', { candidateId });
      return;
    }
    await boss.send(REVIEW_QUEUE, { candidateId });
  };
}
