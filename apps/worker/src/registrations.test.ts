import type { Config, Database, SourceId } from '@goodies-beacon/core';
import {
  assertUniqueQueues,
  createSilentLogger,
  MARKETPLACE_SOURCE_IDS,
  REQUEUE_QUEUE,
  REVIEW_QUEUE,
  SCHEDULE_QUEUE,
} from '@goodies-beacon/core';
import type { PgBoss } from 'pg-boss';
import { describe, expect, it } from 'vitest';
import { workerRegistrations } from './registrations.js';

const logger = createSilentLogger();
const db = {} as Database;
const boss = {} as PgBoss;

function deps(workerSources: readonly SourceId[]) {
  return { config: { workerSources } as unknown as Config, db, logger, boss };
}

function names(workerSources: readonly SourceId[]): string[] {
  return workerRegistrations(deps(workerSources)).map(({ name }) => name);
}

describe('workerRegistrations', () => {
  it('subscribes to every source and the shared queues when WORKER_SOURCES is empty', () => {
    expect(names([])).toEqual([
      ...MARKETPLACE_SOURCE_IDS.map((id) => `poll.${id}`),
      'availability.ebay',
      'heartbeat.worker',
      'rates.refresh',
      REVIEW_QUEUE,
      REQUEUE_QUEUE,
      SCHEDULE_QUEUE,
    ]);
  });

  /** A narrowed worker is a satellite: it polls, and the core keeps the shared jobs. */
  it('subscribes only to the named poll queues when WORKER_SOURCES narrows it', () => {
    expect(names(['ebay'])).toEqual(['poll.ebay', 'availability.ebay']);
    expect(names(['vinted', 'mercari_jp'])).toEqual(['poll.vinted', 'poll.mercari_jp']);
  });

  /** P1-38: only a source whose adapter can answer is asked, and by the worker that polls it. */
  it('checks availability every two hours for each polled source whose adapter can', () => {
    const check = workerRegistrations(deps(['ebay'])).find(
      ({ name }) => name === 'availability.ebay',
    );

    expect(check?.schedule?.cron).toBe('0 */2 * * *');
    expect(check?.handler).toBeDefined();
    expect(names(['vinted'])).not.toContain('availability.vinted');
  });

  /**
   * Until P1-12 the review queue was created without a handler, so the jobs a poll sent waited
   * rather than being taken by a placeholder and discarded. The reviewer now consumes it, and the
   * backlog that accumulated is what it finds on first start.
   */
  it('consumes the review queue, retrying three times with backoff', () => {
    const review = workerRegistrations(deps([])).find(({ name }) => name === REVIEW_QUEUE);

    expect(review?.handler).toBeDefined();
    // P1-12: "retried three times with backoff".
    expect(review?.queueOptions).toMatchObject({
      retryLimit: 3,
      retryBackoff: true,
    });
    expect(review?.queueOptions?.retryDelay).toBeGreaterThan(0);
  });

  /** A satellite worker polls and nothing else: reviews stay with the core worker (§6). */
  it('leaves the review queue to the core worker when WORKER_SOURCES narrows it', () => {
    expect(workerRegistrations(deps(['ebay'])).map(({ name }) => name)).not.toContain(REVIEW_QUEUE);
  });

  it('installs the reconciler on a schedule so a paused item stops polling without a restart', () => {
    const reconcile = workerRegistrations(deps([])).find(({ name }) => name === SCHEDULE_QUEUE);

    expect(reconcile?.schedule?.cron).toBe('* * * * *');
    expect(reconcile?.handler).toBeDefined();
  });

  /** Without a queue handle nothing can be scheduled; the poll queues still register. */
  it('leaves the reconciler out, loudly, when there is no queue handle', () => {
    const registrations = workerRegistrations({
      config: { workerSources: [] } as unknown as Config,
      db,
      logger,
    });

    expect(registrations.map(({ name }) => name)).not.toContain(SCHEDULE_QUEUE);
  });

  it('registers each queue name exactly once', () => {
    for (const sources of [[], ['ebay'], MARKETPLACE_SOURCE_IDS] as const) {
      const registrations = workerRegistrations(deps(sources));
      expect(() => assertUniqueQueues(registrations)).not.toThrow();
      expect(new Set(registrations.map(({ name }) => name)).size).toBe(registrations.length);
    }
  });
});
