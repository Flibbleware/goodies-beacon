import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { createDb, createPool, type Database } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { candidates, listings, seen, wantedItems } from '../db/schema.js';
import type { CandidateStage } from '../domain/constants.js';
import { itemSaveSchema } from '../items/schema.js';
import { createItem } from '../items/store.js';
import { createSilentLogger } from '../logger.js';
import { createBoss } from '../queue/boss.js';
import { REVIEW_QUEUE } from '../queue/names.js';
import { requeueStuckReviews } from './requeue.js';

/**
 * Against a real pg-boss, because "is there a live job for this candidate" is a question about
 * pg-boss's own table, and the case worth proving — a review the budget cap deferred to next
 * month is left alone — only exists there.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const logger = createSilentLogger();

let pool: Pool | undefined;
let db: Database;
let boss: PgBoss | undefined;
let itemId: string;
let specVersionId: string;
let sequence = 0;

const carmageddon = (): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL('../domain/fixtures/carmageddon.json', import.meta.url), 'utf8'));

const send = (candidateId: string) =>
  (boss as PgBoss).send(REVIEW_QUEUE, { candidateId }) as Promise<unknown>;

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

async function seed(
  stage: CandidateStage,
  options: { foundHoursAgo?: number; touchedHoursAgo?: number } = {},
) {
  sequence += 1;
  const [listing] = await db
    .insert(listings)
    .values({
      source: 'ebay',
      externalId: `requeue-${sequence}`,
      url: `https://example.com/${sequence}`,
      title: 'Carmageddon big box',
      priceAmount: '120.00',
      priceCurrency: 'GBP',
      images: [],
    })
    .returning({ id: listings.id });
  if (!listing) throw new Error('could not seed the listing');

  const [candidate] = await db
    .insert(candidates)
    .values({
      wantedItemId: itemId,
      listingId: listing.id,
      specVersionId,
      origin: 'poll',
      stage,
      createdAt: hoursAgo(options.foundHoursAgo ?? 2),
      updatedAt: hoursAgo(options.touchedHoursAgo ?? 1),
    })
    .returning({ id: candidates.id });
  if (!candidate) throw new Error('could not seed the candidate');
  return candidate.id;
}

async function liveJobs(): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    select data ->> 'candidateId' as id from pgboss.job
    where name = ${REVIEW_QUEUE} and state in ('created', 'retry', 'active')
    order by id`);
  return rows.rows.map((row) => row.id);
}

describe.skipIf(!databaseUrl)('putting stuck reviews back on the queue', () => {
  beforeAll(async () => {
    const url = databaseUrl as string;
    await runMigrations(url);
    pool = createPool(url);
    db = createDb(pool);

    const config = parseConfig({
      DATABASE_URL: url,
      GOODIES_BEACON_HOST: 'beacon.test',
      GOODIES_BEACON_SECRET_KEY: randomBytes(32).toString('base64'),
      ROLE: 'worker',
    });
    boss = createBoss(config, logger, { schedule: false, supervise: false });
    await boss.start();
    await boss.createQueue(REVIEW_QUEUE);
  });

  afterAll(async () => {
    await boss?.stop({ graceful: false });
    await pool?.end();
  });

  beforeEach(async () => {
    await db.execute(sql`delete from pgboss.job where name = ${REVIEW_QUEUE}`);
    await db.delete(candidates);
    await db.delete(listings);
    await db.delete(seen);
    await db.delete(wantedItems);
    sequence = 0;
    const created = await createItem(
      db,
      itemSaveSchema.parse({ title: 'Carmageddon big box', spec: carmageddon() }),
    );
    itemId = created.itemId;
    specVersionId = created.versionId;
  });

  it('sends a job to each candidate whose review gave up, and to none that is fine', async () => {
    const failed = await seed('failed');
    const stalled = await seed('prefiltered');
    await seed('reviewed');

    const ids = await requeueStuckReviews(db, send);

    expect(ids.sort()).toEqual([failed, stalled].sort());
    expect(await liveJobs()).toEqual([failed, stalled].sort());
  });

  it('leaves a review deferred to next month by the budget cap where it is', async () => {
    const deferred = await seed('failed');
    await (boss as PgBoss).send(
      REVIEW_QUEUE,
      { candidateId: deferred },
      { startAfter: new Date(Date.now() + 20 * 86_400_000) },
    );

    expect(await requeueStuckReviews(db, send)).toEqual([]);
    expect(await liveJobs()).toEqual([deferred]);
  });

  it('does not race a poll that has stored a candidate and not yet sent its job', async () => {
    await seed('new', { foundHoursAgo: 0, touchedHoursAgo: 0 });
    expect(await requeueStuckReviews(db, send)).toEqual([]);
  });

  it('sends each candidate once, however often or concurrently it is run', async () => {
    const failed = await seed('failed');

    const [first, second] = await Promise.all([
      requeueStuckReviews(db, send),
      requeueStuckReviews(db, send),
    ]);
    const third = await requeueStuckReviews(db, send);

    expect([...first, ...second, ...third]).toEqual([failed]);
    expect(await liveJobs()).toEqual([failed]);
  });

  it('stops sweeping a candidate three days after it was found, though the button still sends it', async () => {
    const old = await seed('failed', { foundHoursAgo: 4 * 24 });

    expect(await requeueStuckReviews(db, send, { recentOnly: true })).toEqual([]);
    expect(await requeueStuckReviews(db, send)).toEqual([old]);
  });

  it('narrows to one candidate when the button on its page asks', async () => {
    const one = await seed('failed');
    await seed('failed');

    expect(await requeueStuckReviews(db, send, { candidateId: one })).toEqual([one]);
  });
});
