/**
 * SERIAL, disposable local server only: the production release operator for 0024 against real PostgreSQL (17 in the
 * local rehearsal and in the CI service).
 *
 * Creates its own database `daybook_ticket` (the name the operator requires) on the local CI or rehearsal server, migrates
 * it to 0023 with the standard migrator, seeds fictitious tickets (40,000 in the local rehearsal, 3,000 in the CI), two
 * messages per ticket and an SLA outcome for every resolved ticket, and runs the real operator:
 * - audit from 0023 (0024 pending), and a changed file stops with migration_source_hash_mismatch;
 * - lock_timeout (3 s, 55P03) in every path, with nothing left behind: an audit behind an ACCESS EXCLUSIVE holder; an
 *   apply behind a long reader on tickets; an apply behind a long reader on ticketSlaOutcomes only (the tickets ALTERs
 *   already ran in the same transaction and are reverted too); a dry-run behind a long reader on tickets. It measures what
 *   a failed attempt costs the app (writes and reads of tickets wait while it waits);
 * - objects injected DURING the apply by an event trigger abort it before the COMMIT: a foreign key, a VALIDATE, another
 *   default, another column type, an index;
 * - dry-run leaves nothing; apply under a concurrent writer and reader on tickets measures blockedMs (the longest write)
 *   and readBlockedMs; tickets and ticketSlaOutcomes keep their relfilenode (no rewrite), the CHECKs stay
 *   convalidated=false, no row is backfilled, and the CHECKs act on new writes;
 * - the post-apply audit detects a VALIDATE, an absent CHECK, a CHECK with another list or without NOT VALID, another
 *   default or column type, and a changed file; it passes again once each change is undone.
 * Drops the database at the end. Never reaches a provider; fictitious data only.
 *
 * CI: part of DATABASE_CHECKS. Local rehearsal (disposable PostgreSQL 17, no database named daybook_ticket):
 *   DAYBOOK_LOCAL_REHEARSAL=0024 DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/postgres?sslmode=disable' \
 *   node --import tsx scripts/check-evolution-0024-database.mjs
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { databaseCheckCi } from './database-check-target.mjs';
import {
  TICKET_PRIORITY_SOURCE_CATALOG,
  evolutionFailureReport,
  loadEvolutionMigrationArtifacts,
  runEvolutionMigrationOperator,
} from './migrate-evolution-production.mjs';

const databaseCi = databaseCheckCi();
const server = new URL(process.env.DATABASE_URL || '');
assert.ok(['postgres:', 'postgresql:'].includes(server.protocol));
assert.ok(['127.0.0.1', 'localhost'].includes(server.hostname), 'Solo un servidor PostgreSQL local y desechable.');
if (!databaseCi)
  assert.equal(process.env.DAYBOOK_LOCAL_REHEARSAL, '0024', 'Ensayo local: defina DAYBOOK_LOCAL_REHEARSAL=0024.');
assert.notEqual(process.env.VERCEL_ENV, 'production');
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'VAPID_PRIVATE_KEY', 'DIRECT_DATABASE_URL'])
  assert.ok(!process.env[name], `${name} debe estar vacío.`);
/** The short version runs in the CI; the local rehearsal seeds about as many tickets as the review asked for. */
const TICKETS = Number(process.env.DAYBOOK_REHEARSAL_TICKETS || (databaseCi ? 3000 : 40000));
assert.ok(Number.isSafeInteger(TICKETS) && TICKETS >= 1000 && TICKETS <= 200000);
const target = new URL(server.toString());
target.pathname = '/daybook_ticket';
const now = '2026-12-25T12:00:00.000Z';
const TAG = '0024_ticket_priority_source';
const TICKET_COLUMNS = ['prioritySource', 'requesterTier', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'];
const OUTCOME_COLUMNS = ['initialPriority', 'finalPriority'];
const CHECKS = TICKET_PRIORITY_SOURCE_CATALOG.constraints.map(item => item.name);
const sqlTable = table => (table === 'tickets' ? 'tickets' : `"${table}"`);
/** ALTER TABLE … plus the reviewed ADD CONSTRAINT text, to put a CHECK back exactly as 0024 adds it. */
const readd = name => {
  const item = TICKET_PRIORITY_SOURCE_CATALOG.constraints.find(row => row.name === name);
  return `ALTER TABLE ${sqlTable(item.table)} ${item.statement}`;
};
const dropCheck = name => {
  const item = TICKET_PRIORITY_SOURCE_CATALOG.constraints.find(row => row.name === name);
  return `ALTER TABLE ${sqlTable(item.table)} DROP CONSTRAINT ${name}`;
};

async function folderThrough0023() {
  const source = new URL('../drizzle-postgres/', import.meta.url),
    journal = JSON.parse(await readFile(new URL('meta/_journal.json', source), 'utf8')),
    entries = journal.entries.slice(0, 24),
    directory = await mkdtemp(join(tmpdir(), 'daybook-rehearsal-0024-'));
  assert.equal(entries.at(-1).tag, '0023_member_attributes');
  await mkdir(join(directory, 'meta'));
  await writeFile(join(directory, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  for (const entry of entries)
    await writeFile(join(directory, `${entry.tag}.sql`), await readFile(new URL(`${entry.tag}.sql`, source)));
  return directory;
}

async function connect(name) {
  const client = new pg.Client({ connectionString: target.toString(), application_name: name });
  await client.connect();
  await client.query("SET statement_timeout='90s'");
  return client;
}

async function rehearse(db, operator) {
  const run = (mode, through = '0024', artifacts) =>
    runEvolutionMigrationOperator(operator, { mode, through, ...(artifacts ? { artifacts } : {}) });
  const codeOf = async promise => {
    try {
      await promise;
    } catch (error) {
      return evolutionFailureReport(error).code;
    }
    return 'PASS';
  };
  const journalRows = async () =>
    (await db.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')).rows[0].n;
  const columnsOf = async table =>
    (
      await db.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
        [table],
      )
    ).rows.map(row => row.column_name);
  const relfilenodes = async () =>
    (
      await db.query(
        `SELECT relname,relfilenode::text FROM pg_class WHERE oid IN ('public.tickets'::regclass,'public."ticketSlaOutcomes"'::regclass) ORDER BY relname COLLATE "C"`,
      )
    ).rows;
  const checks = async () =>
    (
      await db.query(
        `SELECT conname,convalidated,pg_get_constraintdef(oid,true) AS definition FROM pg_constraint WHERE conrelid IN ('public.tickets'::regclass,'public."ticketSlaOutcomes"'::regclass) AND conname=ANY($1::text[]) ORDER BY conname COLLATE "C"`,
        [CHECKS],
      )
    ).rows;
  /** What PostgreSQL reports for 0024, for a quick diagnosis if the reviewed catalog does not match. */
  async function diagnose() {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path=public');
      const sql = await readFile(new URL(`../drizzle-postgres/${TAG}.sql`, import.meta.url), 'utf8');
      for (const statement of sql.split('--> statement-breakpoint')) await client.query(statement);
      const constraints = (
          await client.query(
            `SELECT conname,convalidated,pg_get_constraintdef(oid,true) AS definition FROM pg_constraint WHERE conname=ANY($1::text[]) ORDER BY 1`,
            [CHECKS],
          )
        ).rows,
        columns = (
          await client.query(
            `SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS data_type,a.attnotnull,pg_get_expr(d.adbin,d.adrelid) AS column_default FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE c.oid IN ('public.tickets'::regclass,'public."ticketSlaOutcomes"'::regclass) AND a.attname=ANY($1::text[]) ORDER BY 1,2`,
            [[...TICKET_COLUMNS, ...OUTCOME_COLUMNS]],
          )
        ).rows;
      console.error(JSON.stringify({ postgresCatalog0024: { constraints, columns } }, null, 2));
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  }

  const version = (
    await db.query("SELECT current_setting('server_version') AS v, current_setting('server_version_num')::int AS n")
  ).rows[0];
  if (!databaseCi) assert.equal(Math.floor(version.n / 10000), 17, `PostgreSQL 17 para el ensayo (hay ${version.v}).`);
  // The event trigger that injects objects during the apply needs a superuser (the disposable server's own user).
  assert.equal((await db.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0]?.rolsuper, true);

  // 0023 with fictitious tickets in two workspaces: two messages each and an SLA outcome for every resolved one.
  await db.query(
    `INSERT INTO organizations (id,"ownerId",name,"createdAt") VALUES ('rehearsal-org-a','rehearsal-owner-a','Espacio ficticio A',$1),('rehearsal-org-b','rehearsal-owner-b','Espacio ficticio B',$1)`,
    [now],
  );
  await db.query(
    `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,status,priority,"createdAt","updatedAt","dueAt")
     SELECT CASE WHEN g%2=0 THEN 'rehearsal-owner-a' ELSE 'rehearsal-owner-b' END, 'rehearsal-ticket-'||g,
       'Ticket ficticio '||g, 'Persona ficticia '||g, 'persona'||g||'@example.test', 'Soporte',
       CASE WHEN g%3=0 THEN 'resolved' ELSE 'open' END, (ARRAY['low','normal','high','urgent'])[1+g%4], $1, $1, $1
     FROM generate_series(1,$2::int) g`,
    [now, TICKETS],
  );
  await db.query(
    `INSERT INTO messages ("ownerId","ticketId",author,body,kind,"createdAt")
     SELECT t."ownerId", t.id, 'Persona ficticia', 'Mensaje ficticio '||t.id||'-'||k, 'reply', $1
     FROM tickets t CROSS JOIN generate_series(1,2) k`,
    [now],
  );
  await db.query(
    `INSERT INTO "ticketSlaOutcomes" (id,"ownerId","ticketId","dueAt","resolvedAt")
     SELECT 'rehearsal-outcome-'||t.id, t."ownerId", t.id, $1, $1 FROM tickets t WHERE t.status='resolved'`,
    [now],
  );
  await db.query('ANALYZE tickets, messages, "ticketSlaOutcomes"');
  const counts = (
    await db.query(
      `SELECT (SELECT count(*) FROM tickets)::int AS tickets,(SELECT count(*) FROM messages)::int AS messages,(SELECT count(*) FROM "ticketSlaOutcomes")::int AS outcomes`,
    )
  ).rows[0];
  assert.equal(counts.tickets, TICKETS);
  const ticketColumns0023 = await columnsOf('tickets'),
    outcomeColumns0023 = await columnsOf('ticketSlaOutcomes'),
    nodes0023 = await relfilenodes();
  assert.equal(await journalRows(), 24);
  /** After any failed attempt: nothing of 0024 is left, and neither table was rewritten. */
  const untouched = async label => {
    assert.equal(await journalRows(), 24, label);
    assert.deepEqual(await columnsOf('tickets'), ticketColumns0023, label);
    assert.deepEqual(await columnsOf('ticketSlaOutcomes'), outcomeColumns0023, label);
    assert.deepEqual(await checks(), [], label);
    assert.deepEqual(await relfilenodes(), nodes0023, label);
  };

  assert.deepEqual((await run('audit')).pendingMigrations, [TAG]);

  // A changed file stops before any change, even under the write modes.
  const tampered = await loadEvolutionMigrationArtifacts('0024');
  tampered.files[24].content = Buffer.from(tampered.files[24].content.toString('utf8').replace("'manual'", "'forced'"));
  for (const mode of ['audit', 'apply'])
    assert.equal(await codeOf(run(mode, '0024', tampered)), 'migration_source_hash_mismatch', mode);
  await untouched('hash');

  /**
   * While `work` runs, a writer (UPDATE tickets) and a reader (SELECT tickets by id) loop on their own connections; each
   * reports its longest single statement. A write waits for as long as the operator holds its SHARE ROW EXCLUSIVE locks;
   * a read waits only behind the ACCESS EXCLUSIVE that an ALTER TABLE asks for (or holds until the COMMIT).
   */
  async function underLoad(work) {
    const writer = await connect('daybook-rehearsal-0024-writer'),
      reader = await connect('daybook-rehearsal-0024-reader'),
      state = { done: false },
      id = () => 1 + Math.floor(Math.random() * TICKETS);
    const loop = async (client, sql, values) => {
      let maxMs = 0,
        count = 0;
      while (!state.done) {
        const started = performance.now();
        await client.query(sql, values());
        maxMs = Math.max(maxMs, performance.now() - started);
        count++;
        await sleep(10);
      }
      return { maxMs: Math.round(maxMs), count };
    };
    const probes = Promise.all([
      loop(writer, 'UPDATE tickets SET "updatedAt"=$1 WHERE id=$2', () => [new Date().toISOString(), id()]),
      loop(reader, 'SELECT id,status FROM tickets WHERE id=$1', () => [id()]),
    ]);
    try {
      await sleep(150);
      const started = performance.now();
      let outcome;
      try {
        outcome = { value: await work() };
      } catch (error) {
        outcome = { code: evolutionFailureReport(error).code };
      } finally {
        state.done = true;
      }
      const elapsedMs = Math.round(performance.now() - started),
        [write, read] = await probes;
      return { ...outcome, elapsedMs, write, read };
    } finally {
      state.done = true;
      await probes.catch(() => undefined);
      await writer.end().catch(() => undefined);
      await reader.end().catch(() => undefined);
    }
  }
  /** Runs `work` while `holder` keeps `statement` open in a transaction (a long reader, or an exclusive lock). */
  async function behind(statement, work) {
    const holder = await connect('daybook-rehearsal-0024-holder');
    try {
      await holder.query('BEGIN');
      await holder.query(statement);
      return await work();
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await holder.end();
    }
  }
  const timedOut = (attempt, label) => {
    assert.equal(attempt.code, '55P03', `${label}: ${JSON.stringify(attempt)}`);
    assert.ok(attempt.elapsedMs >= 2900 && attempt.elapsedMs < 30000, `${label}: elapsedMs=${attempt.elapsedMs}`);
  };

  // lock_timeout in every path. The audit only reads, so only an exclusive lock can hold it.
  const auditAttempt = await behind('LOCK TABLE "ticketSlaOutcomes" IN ACCESS EXCLUSIVE MODE', () =>
    underLoad(() => run('audit')),
  );
  timedOut(auditAttempt, 'audit');
  await untouched('audit');
  // A long reader on tickets (a metrics snapshot, a backup): the first ALTER TABLE waits 3 s and everything reverts.
  const failedAttempt = await behind('SELECT count(*) FROM tickets', () => underLoad(() => run('apply')));
  timedOut(failedAttempt, 'apply behind a reader on tickets');
  await untouched('apply behind a reader on tickets');
  // A long reader on ticketSlaOutcomes only: the tickets columns and CHECKs already ran in the transaction; the fourth
  // statement times out and the tickets part is reverted with it (never half applied).
  const lateAttempt = await behind('SELECT count(*) FROM "ticketSlaOutcomes"', () => underLoad(() => run('apply')));
  timedOut(lateAttempt, 'apply behind a reader on ticketSlaOutcomes');
  await untouched('apply behind a reader on ticketSlaOutcomes');
  const dryAttempt = await behind('SELECT count(*) FROM tickets', () => underLoad(() => run('dry-run')));
  timedOut(dryAttempt, 'dry-run');
  await untouched('dry-run');

  // Objects injected DURING the apply (by an event trigger, once per transaction): the operator aborts before COMMIT.
  await db.query('CREATE SCHEMA rehearsal');
  const exists = condition => `EXISTS (${condition})`;
  const column = (table, name) =>
    exists(
      `SELECT 1 FROM pg_attribute WHERE attrelid='public.${sqlTable(table)}'::regclass AND attname='${name}' AND NOT attisdropped`,
    );
  const constraint = name => exists(`SELECT 1 FROM pg_constraint WHERE conname='${name}'`);
  for (const [label, condition, statement, code] of [
    [
      'foreign key',
      column('tickets', 'requesterAreaId'),
      'ALTER TABLE public.tickets ADD CONSTRAINT tickets_requester_area_fk FOREIGN KEY ("requesterAreaId") REFERENCES public."memberAreas"(id) NOT VALID',
      'unexpected_evolution_constraint',
    ],
    [
      'VALIDATE',
      constraint('tickets_priority_source'),
      'ALTER TABLE public.tickets VALIDATE CONSTRAINT tickets_priority_source',
      'unexpected_evolution_constraint_validation',
    ],
    [
      'another default',
      column('tickets', 'prioritySource'),
      `ALTER TABLE public.tickets ALTER COLUMN "prioritySource" SET DEFAULT 'tier'`,
      'evolution_added_column_schema_mismatch',
    ],
    [
      'another column type',
      column('tickets', 'requesterJobTitle'),
      'ALTER TABLE public.tickets ALTER COLUMN "requesterJobTitle" TYPE varchar',
      'evolution_added_column_schema_mismatch',
    ],
    [
      'an index',
      column('ticketSlaOutcomes', 'finalPriority'),
      'CREATE INDEX ticket_sla_outcomes_final ON public."ticketSlaOutcomes" ("finalPriority")',
      'unexpected_evolution_index',
    ],
  ]) {
    await db.query(`CREATE FUNCTION rehearsal.inject() RETURNS event_trigger LANGUAGE plpgsql AS $inject$
      BEGIN
        IF current_setting('rehearsal.injected', true) IS DISTINCT FROM 'yes' AND ${condition} THEN
          PERFORM set_config('rehearsal.injected', 'yes', true);
          EXECUTE '${statement.replaceAll("'", "''")}';
        END IF;
      END $inject$`);
    await db.query(
      `CREATE EVENT TRIGGER rehearsal_inject ON ddl_command_end WHEN TAG IN ('ALTER TABLE') EXECUTE FUNCTION rehearsal.inject()`,
    );
    try {
      assert.equal(await codeOf(run('apply')), code, label);
    } finally {
      await db.query('DROP EVENT TRIGGER IF EXISTS rehearsal_inject');
      await db.query('DROP FUNCTION IF EXISTS rehearsal.inject()');
    }
    await untouched(label);
    assert.equal(
      (await db.query(`SELECT to_regclass('public.ticket_sla_outcomes_final') AS r`)).rows[0].r,
      null,
      label,
    );
  }
  await db.query('DROP SCHEMA rehearsal');

  // Dry-run leaves nothing.
  assert.equal((await run('dry-run')).migration, 'would_apply');
  await untouched('dry-run');

  // Apply under a concurrent writer and reader on tickets.
  const applied = await underLoad(() => run('apply'));
  if (applied.code) {
    if (/mismatch|unexpected_evolution/.test(applied.code)) await diagnose();
    assert.fail(`apply: ${JSON.stringify(applied)}`);
  }
  assert.deepEqual([applied.value.migration, applied.value.appliedMigrations], ['applied', [TAG]]);
  assert.ok(Number(applied.value.preservedRows) >= counts.tickets + counts.messages + counts.outcomes);
  assert.ok(applied.write.count >= 2 && applied.read.count >= 2, JSON.stringify(applied));
  assert.ok(applied.write.maxMs < 30000 && applied.read.maxMs < 30000, JSON.stringify(applied));
  assert.equal(await journalRows(), 25);
  // ADD COLUMN with a constant default and NOT VALID CHECKs: no rewrite of tickets or ticketSlaOutcomes.
  assert.deepEqual(await relfilenodes(), nodes0023);
  assert.deepEqual(await columnsOf('tickets'), [...ticketColumns0023, ...TICKET_COLUMNS]);
  assert.deepEqual(await columnsOf('ticketSlaOutcomes'), [...outcomeColumns0023, ...OUTCOME_COLUMNS]);
  assert.deepEqual(
    (await checks()).map(row => [row.conname, row.convalidated]),
    [
      ['ticket_sla_outcomes_priorities', false],
      ['tickets_priority_source', false],
      ['tickets_requester_tier', false],
    ],
  );
  const backfilled = (
    await db.query(
      `SELECT (SELECT count(*) FROM tickets WHERE "prioritySource"<>'default' OR "requesterTier" IS NOT NULL OR "requesterJobTitle" IS NOT NULL OR "requesterAreaId" IS NOT NULL OR "requesterAreaName" IS NOT NULL)::int AS tickets,
        (SELECT count(*) FROM "ticketSlaOutcomes" WHERE "initialPriority" IS NOT NULL OR "finalPriority" IS NOT NULL)::int AS outcomes`,
    )
  ).rows[0];
  assert.deepEqual(backfilled, { tickets: 0, outcomes: 0 });
  assert.equal((await run('audit')).migration, 'already_applied_no_changes');

  // The CHECKs act on new and changed rows; main's INSERT (naming its columns) still works and gets 'default'.
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const created = (
      await client.query(
        `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,"createdAt","updatedAt","dueAt") VALUES ('rehearsal-owner-a','rehearsal-after-0024','Ticket ficticio nuevo','Persona ficticia','nueva@example.test','Soporte',$1,$1,$1) RETURNING id,"prioritySource","requesterTier"`,
        [now],
      )
    ).rows[0];
    assert.deepEqual([created.prioritySource, created.requesterTier], ['default', null]);
    await client.query(
      `UPDATE tickets SET "prioritySource"='tier',"requesterTier"='high',"requesterJobTitle"='Jefatura',"requesterAreaId"='area-ficticia',"requesterAreaName"='Operaciones' WHERE id=$1`,
      [created.id],
    );
    await client.query(
      `UPDATE "ticketSlaOutcomes" SET "initialPriority"='high',"finalPriority"='normal' WHERE id='rehearsal-outcome-3'`,
    );
    for (const [sql, code] of [
      [`UPDATE tickets SET "prioritySource"='forced' WHERE id=${created.id}`, '23514'],
      [`UPDATE tickets SET "prioritySource"=NULL WHERE id=${created.id}`, '23502'],
      [`UPDATE tickets SET "requesterTier"='urgent' WHERE id=${created.id}`, '23514'],
      [`UPDATE "ticketSlaOutcomes" SET "initialPriority"='critical' WHERE id='rehearsal-outcome-3'`, '23514'],
      // The other one NULL does not let an invalid value through (NULL AND false is false).
      [`UPDATE "ticketSlaOutcomes" SET "finalPriority"='x' WHERE id='rehearsal-outcome-6'`, '23514'],
    ]) {
      await client.query('SAVEPOINT rehearsal_write');
      await assert.rejects(client.query(sql), error => error.code === code, sql);
      await client.query('ROLLBACK TO SAVEPOINT rehearsal_write');
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }

  // The post-apply audit detects hand-made changes; each one is undone before the next.
  for (const [label, change, undo, code] of [
    [
      'VALIDATE',
      ['ALTER TABLE tickets VALIDATE CONSTRAINT tickets_priority_source'],
      [dropCheck('tickets_priority_source'), readd('tickets_priority_source')],
      'unexpected_evolution_constraint_validation',
    ],
    [
      'absent CHECK',
      [dropCheck('tickets_requester_tier')],
      [readd('tickets_requester_tier')],
      'evolution_constraint_missing',
    ],
    [
      'CHECK with another list',
      [
        dropCheck('tickets_priority_source'),
        readd('tickets_priority_source').replace("'manual')", "'manual','forced')"),
      ],
      [dropCheck('tickets_priority_source'), readd('tickets_priority_source')],
      'evolution_constraint_definition_mismatch',
    ],
    [
      'CHECK without NOT VALID',
      [dropCheck('ticket_sla_outcomes_priorities'), readd('ticket_sla_outcomes_priorities').replace(' NOT VALID', '')],
      [dropCheck('ticket_sla_outcomes_priorities'), readd('ticket_sla_outcomes_priorities')],
      'unexpected_evolution_constraint_validation',
    ],
    [
      'another default',
      [`ALTER TABLE tickets ALTER COLUMN "prioritySource" SET DEFAULT 'tier'`],
      [`ALTER TABLE tickets ALTER COLUMN "prioritySource" SET DEFAULT 'default'`],
      'evolution_added_column_schema_mismatch',
    ],
    [
      'another column type',
      ['ALTER TABLE tickets ALTER COLUMN "requesterJobTitle" TYPE varchar'],
      ['ALTER TABLE tickets ALTER COLUMN "requesterJobTitle" TYPE text'],
      'evolution_added_column_schema_mismatch',
    ],
  ]) {
    for (const statement of change) await db.query(statement);
    assert.equal(await codeOf(run('audit')), code, label);
    for (const statement of undo) await db.query(statement);
    assert.equal((await run('audit')).migration, 'already_applied_no_changes', label);
  }
  assert.equal(await codeOf(run('audit', '0024', tampered)), 'migration_source_hash_mismatch');
  assert.equal((await run('audit')).migration, 'already_applied_no_changes');
  assert.deepEqual(await relfilenodes(), nodes0023);

  const cost = attempt => ({
    waitMs: attempt.elapsedMs,
    writeBlockedMs: attempt.write.maxMs,
    readBlockedMs: attempt.read.maxMs,
  });
  return {
    postgres: version.v,
    ...counts,
    applyMs: applied.elapsedMs,
    blockedMs: applied.write.maxMs,
    readBlockedMs: applied.read.maxMs,
    writesDuringApply: applied.write.count,
    failedAttempt: cost(failedAttempt),
    lateFailedAttempt: cost(lateAttempt),
    auditTimeoutMs: auditAttempt.elapsedMs,
    dryRunTimeoutMs: dryAttempt.elapsedMs,
    relfilenodeUnchanged: true,
  };
}

const admin = new pg.Client({ connectionString: server.toString() });
await admin.connect();
let created = false,
  folder;
try {
  assert.equal(
    (await admin.query("SELECT count(*)::int AS n FROM pg_database WHERE datname='daybook_ticket'")).rows[0].n,
    0,
    'Ya existe una base daybook_ticket en este servidor: use un servidor desechable.',
  );
  await admin.query('CREATE DATABASE daybook_ticket');
  created = true;
  folder = await folderThrough0023();
  const db = new pg.Pool({ connectionString: target.toString(), max: 3 }),
    operator = new pg.Client({ connectionString: target.toString(), application_name: 'daybook-rehearsal-0024' });
  try {
    await migrate(drizzle({ client: db }), { migrationsFolder: folder });
    await operator.connect();
    console.log(JSON.stringify({ result: 'PASS', rehearsal: '0024', ...(await rehearse(db, operator)) }));
  } finally {
    await operator.end().catch(() => undefined);
    await db.end();
  }
} finally {
  if (folder) await rm(folder, { recursive: true, force: true });
  if (created) await admin.query('DROP DATABASE IF EXISTS daybook_ticket WITH (FORCE)');
  await admin.end();
}
