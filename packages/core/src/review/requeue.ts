import { sql } from 'drizzle-orm';
import { REQUEUE_WINDOW_DAYS } from '../candidates/schema.js';
import type { Database } from '../db/client.js';
import type { Logger } from '../logger.js';
import { QUEUE_SCHEMA } from '../queue/boss.js';
import { REQUEUE_QUEUE, REVIEW_QUEUE } from '../queue/names.js';
import type { QueueRegistration } from '../queue/registry.js';

/**
 * Putting stuck reviews back on the queue.
 *
 * A review job gets three attempts with backoff (P1-12), all inside about seven minutes. An
 * outage longer than that — a provider account out of credit, a model retired — exhausts them,
 * and pg-boss keeps the job as `failed` and never looks at it again, so the candidate sits
 * without a verdict indefinitely. This finds every candidate with no verdict and no review job
 * still waiting or running, and sends it one.
 *
 * A candidate whose review was deferred by the budget cap has a job waiting until next month, so
 * it is not stuck and is left alone; queueing it again would spend the budget the cap is holding.
 */

/** Hourly, off the hour so it does not land with every poll scheduled on it. */
export const REQUEUE_CRON = '41 * * * *';

/**
 * A poll stores a candidate and then sends its job, so one touched this recently may simply not
 * have been sent yet. A failed candidate is exempt: it already had its job, and its pg-boss row
 * says whether that job is still alive.
 */
const QUIET_MINUTES = 10;

export interface RequeueScope {
  /** The hourly sweep's rule: only candidates found within `REQUEUE_WINDOW_DAYS`. */
  readonly recentOnly?: boolean | undefined;
  readonly wantedItemId?: string | undefined;
  readonly candidateId?: string | undefined;
}

/**
 * Sends a review job for every stuck candidate in scope and returns their ids.
 *
 * The hourly sweep and the button can run at the same moment, from different processes, and two
 * of them choosing the same candidate would send it twice and pay for two reviews. An advisory
 * lock held for the length of the transaction makes the second wait, and by the time it reads,
 * the first one's jobs are rows in pg-boss and the candidates are no longer stuck.
 */
export async function requeueStuckReviews(
  db: Database,
  send: (candidateId: string) => Promise<unknown>,
  scope: RequeueScope = {},
): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${REQUEUE_QUEUE}))`);

    const stuck = await tx.execute<{ id: string }>(sql`
      select c.id
      from candidates c
      where c.stage <> 'reviewed'
        and (c.stage = 'failed' or c.updated_at < now() - make_interval(mins => ${QUIET_MINUTES}))
        ${scope.recentOnly ? sql`and c.created_at > now() - make_interval(days => ${REQUEUE_WINDOW_DAYS})` : sql``}
        ${scope.wantedItemId ? sql`and c.wanted_item_id = ${scope.wantedItemId}` : sql``}
        ${scope.candidateId ? sql`and c.id = ${scope.candidateId}` : sql``}
        and not exists (
          select 1
          from ${sql.raw(QUEUE_SCHEMA)}.job j
          where j.name = ${REVIEW_QUEUE}
            and j.state in ('created', 'retry', 'active')
            and j.data ->> 'candidateId' = c.id::text
        )
      order by c.created_at
    `);

    const ids = stuck.rows.map((row) => row.id);
    for (const id of ids) await send(id);
    return ids;
  });
}

/** The hourly sweep, run by the core worker alongside the reviewer. */
export function requeueRegistration(
  db: Database,
  send: (candidateId: string) => Promise<unknown>,
  logger: Logger,
): QueueRegistration {
  return {
    name: REQUEUE_QUEUE,
    queueOptions: {
      // The next run is an hour away and finds whatever this one missed.
      policy: 'short',
      retryLimit: 0,
      expireInSeconds: 300,
      retentionSeconds: 86_400,
    },
    schedule: { cron: REQUEUE_CRON },
    handler: async () => {
      const ids = await requeueStuckReviews(db, send, { recentOnly: true });
      if (ids.length > 0) logger.info('stuck reviews queued again', { count: ids.length });
    },
  };
}
