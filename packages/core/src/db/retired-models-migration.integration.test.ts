import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate.js';

/**
 * OpenAI shut down the gpt-5 family on 2026-12-11. A saved Settings document froze whatever
 * defaults the install had when it was first saved, so this proves the rewrite against a stored
 * document rather than the defaults, which no longer name a retired model.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
/** The last migration before the rewrite. */
const BEFORE = '0019_mean_stark_industries';

const scratch = `gb_retired_models_${process.pid}_${Date.now()}`;
let admin: Pool | undefined;
let pool: Pool | undefined;
let url: string;
let folder: string | undefined;

describe.skipIf(!databaseUrl)('the retired OpenAI models migration', () => {
  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, max: 1 });
    await admin.query(`create database ${scratch}`);
    const parsed = new URL(databaseUrl as string);
    parsed.pathname = `/${scratch}`;
    url = parsed.toString();
    pool = new Pool({ connectionString: url, max: 1 });

    folder = mkdtempSync(join(tmpdir(), 'gb-migrations-'));
    mkdirSync(join(folder, 'meta'));
    const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8'));
    const stop = journal.entries.findIndex((entry: { tag: string }) => entry.tag === BEFORE);
    journal.entries = journal.entries.slice(0, stop + 1);
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const entry of journal.entries as { tag: string }[]) {
      copyFileSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
    }
    await migrate(drizzle(pool), { migrationsFolder: folder });

    const stored = {
      instance: { timezone: 'Europe/London' },
      ai: {
        roles: {
          interviewer: 'anthropic:claude-opus-5',
          prefilter: 'openai:gpt-5-nano',
          reviewer: 'openai:gpt-5-mini',
        },
        openai: { apiKey: 'enc:v1:whatever' },
        monthlyBudget: 20,
      },
    };
    await pool.query('insert into settings (id, data) values (1, $1)', [JSON.stringify(stored)]);

    await runMigrations(url);
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`drop database if exists ${scratch} with (force)`);
    await admin?.end();
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("moves each retired model to OpenAI's named replacement and leaves the rest alone", async () => {
    const result = await pool?.query('select data from settings where id = 1');
    expect(result?.rows[0]?.data).toEqual({
      instance: { timezone: 'Europe/London' },
      ai: {
        roles: {
          interviewer: 'anthropic:claude-opus-5',
          prefilter: 'openai:gpt-6-luna',
          reviewer: 'openai:gpt-6.1-terra',
        },
        openai: { apiKey: 'enc:v1:whatever' },
        monthlyBudget: 20,
      },
    });
  });
});
