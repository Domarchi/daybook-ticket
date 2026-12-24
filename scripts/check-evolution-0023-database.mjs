/**
 * SERIAL, disposable local server only: the production release operator for 0022 + 0023 against real PostgreSQL.
 *
 * Creates its own database `daybook_ticket` (the name the operator requires) on the local CI or rehearsal server, migrates
 * it to 0021 with the standard migrator, seeds thousands of fictitious people and runs the real operator:
 * - audit from 0021 (0022 and 0023 pending);
 * - members held by a reader: --through=0023 stops at the 3 s lock timeout (55P03) and also reverts 0022;
 * - dry-run --through=0023 leaves nothing; apply 0022 alone, then 0023;
 * - no rewrite of members or securityAudit (same relfilenode), the reviewed catalog with convalidated=false;
 * - the new constraints act on new writes (23503, 23514, 23505);
 * - the post-apply audit passes, and detects a VALIDATE, a missing or changed constraint, a changed index or default.
 * Drops the database at the end. Never reaches a provider; fictitious data only.
 *
 * CI: part of DATABASE_CHECKS. Local rehearsal (disposable PostgreSQL 17, no database named daybook_ticket):
 *   DAYBOOK_LOCAL_REHEARSAL=0023 DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/postgres?sslmode=disable' \
 *   node --import tsx scripts/check-evolution-0023-database.mjs
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { databaseCheckCi } from './database-check-target.mjs';
import {
  MEMBER_ATTRIBUTES_CATALOG,
  evolutionFailureReport,
  runEvolutionMigrationOperator,
} from './migrate-evolution-production.mjs';

const databaseCi = databaseCheckCi();
const server = new URL(process.env.DATABASE_URL || '');
assert.ok(['postgres:', 'postgresql:'].includes(server.protocol));
assert.ok(['127.0.0.1', 'localhost'].includes(server.hostname), 'Solo un servidor PostgreSQL local y desechable.');
if (!databaseCi)
  assert.equal(process.env.DAYBOOK_LOCAL_REHEARSAL, '0023', 'Ensayo local: defina DAYBOOK_LOCAL_REHEARSAL=0023.');
assert.notEqual(process.env.VERCEL_ENV, 'production');
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'VAPID_PRIVATE_KEY', 'DIRECT_DATABASE_URL'])
  assert.ok(!process.env[name], `${name} debe estar vacío.`);
const PEOPLE = Number(process.env.DAYBOOK_REHEARSAL_PEOPLE || 3000);
assert.ok(Number.isSafeInteger(PEOPLE) && PEOPLE >= 1000 && PEOPLE <= 200000);
const target = new URL(server.toString());
target.pathname = '/daybook_ticket';
const now = '2026-12-24T12:00:00.000Z';
const statementOf = name => MEMBER_ATTRIBUTES_CATALOG.constraints.find(item => item.name === name).statement;
const indexStatementOf = name => MEMBER_ATTRIBUTES_CATALOG.indexes.find(item => item.name === name).statement;

async function folderThrough0021() {
  const source = new URL('../drizzle-postgres/', import.meta.url),
    journal = JSON.parse(await readFile(new URL('meta/_journal.json', source), 'utf8')),
    entries = journal.entries.slice(0, 22),
    directory = await mkdtemp(join(tmpdir(), 'daybook-rehearsal-0023-'));
  assert.equal(entries.at(-1).tag, '0021_workspace_logos');
  await mkdir(join(directory, 'meta'));
  await writeFile(join(directory, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  for (const entry of entries)
    await writeFile(join(directory, `${entry.tag}.sql`), await readFile(new URL(`${entry.tag}.sql`, source)));
  return directory;
}

async function rehearse(db, operator) {
  const run = (mode, through) => runEvolutionMigrationOperator(operator, { mode, through });
  const fails = async (promise, code) => {
    let failure;
    try {
      await promise;
    } catch (error) {
      failure = evolutionFailureReport(error).code;
    }
    assert.equal(failure, code);
  };
  const journalRows = async () =>
    (await db.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')).rows[0].n;
  const exists = async name => (await db.query('SELECT to_regclass($1) AS r', [`public."${name}"`])).rows[0].r !== null;
  const memberColumns = async () =>
    (
      await db.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='members' ORDER BY ordinal_position",
      )
    ).rows.map(row => row.column_name);
  const relfilenodes = async () =>
    (
      await db.query(
        `SELECT relname,relfilenode::text FROM pg_class WHERE oid IN ('public.members'::regclass,'public."securityAudit"'::regclass) ORDER BY relname COLLATE "C"`,
      )
    ).rows;
  /** What PostgreSQL reports for 0023, for a quick diagnosis if the reviewed catalog does not match. */
  const catalog = async client => ({
    constraints: (
      await client.query(
        `SELECT r.relname,c.conname,c.contype,c.convalidated,pg_get_constraintdef(c.oid,true) AS definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid WHERE r.oid IN ('public.members'::regclass,'public."memberAreas"'::regclass) AND c.contype<>'n' ORDER BY 1,2`,
      )
    ).rows.filter(
      row => row.relname === 'memberAreas' || /^members_(user_tier|job_title_length|area_owner)$/.test(row.conname),
    ),
    indexes: (await client.query(`SELECT indexname,indexdef FROM pg_indexes WHERE tablename='memberAreas' ORDER BY 1`))
      .rows,
  });
  async function diagnose() {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path=public');
      const sql = await readFile(new URL('../drizzle-postgres/0023_member_attributes.sql', import.meta.url), 'utf8');
      for (const statement of sql.split('--> statement-breakpoint')) await client.query(statement);
      console.error(JSON.stringify({ postgresCatalog0023: await catalog(client) }, null, 2));
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  }

  // 0021 with thousands of fictitious people in two workspaces.
  await db.query(
    `INSERT INTO organizations (id,"ownerId",name,"createdAt") VALUES ('rehearsal-org-a','rehearsal-owner-a','Espacio ficticio A',$1),('rehearsal-org-b','rehearsal-owner-b','Espacio ficticio B',$1)`,
    [now],
  );
  await db.query(
    `INSERT INTO members (id,"organizationId","ownerId",email,name,role,status,"createdAt","updatedAt")
     SELECT 'rehearsal-member-'||g, CASE WHEN g%2=0 THEN 'rehearsal-org-a' ELSE 'rehearsal-org-b' END,
       CASE WHEN g%2=0 THEN 'rehearsal-owner-a' ELSE 'rehearsal-owner-b' END, 'persona'||g||'@example.test',
       'Persona ficticia '||g, 'client', 'active', $1, $1 FROM generate_series(1,$2::int) g`,
    [now, PEOPLE],
  );
  const columns0021 = await memberColumns(),
    nodes0021 = await relfilenodes();
  assert.equal(await journalRows(), 22);

  const audit = await run('audit', '0023');
  assert.deepEqual(audit.pendingMigrations, ['0022_control_campaigns', '0023_member_attributes']);

  // A long reader on members: 0023's ALTER TABLE waits 3 s (lock_timeout) and the whole window rolls back, 0022 too.
  const reader = new pg.Client({ connectionString: target.toString() });
  await reader.connect();
  let blockedMs;
  try {
    await reader.query('BEGIN');
    await reader.query('SELECT count(*) FROM members');
    const started = Date.now();
    await fails(run('dry-run', '0023'), '55P03');
    blockedMs = Date.now() - started;
  } finally {
    await reader.query('ROLLBACK').catch(() => undefined);
    await reader.end();
  }
  assert.ok(blockedMs >= 2900 && blockedMs < 30000, `blockedMs=${blockedMs}`);
  assert.equal(await journalRows(), 22);
  assert.equal(await exists('controlCampaigns'), false);
  assert.equal(await exists('memberAreas'), false);

  // Dry-run of the combined window leaves nothing.
  assert.equal((await run('dry-run', '0023')).migration, 'would_apply');
  assert.equal(await journalRows(), 22);
  assert.equal(await exists('controlCampaigns'), false);
  assert.equal(await exists('memberAreas'), false);
  assert.deepEqual(await memberColumns(), columns0021);

  // 0022 alone (already reviewed), then 0023.
  let started = Date.now();
  assert.deepEqual((await run('apply', '0022')).appliedMigrations, ['0022_control_campaigns']);
  const apply0022Ms = Date.now() - started;
  assert.deepEqual((await run('audit', '0023')).pendingMigrations, ['0023_member_attributes']);
  assert.equal((await run('dry-run', '0023')).migration, 'would_apply');
  assert.equal(await exists('memberAreas'), false);
  started = Date.now();
  let applied;
  try {
    applied = await run('apply', '0023');
  } catch (error) {
    if (/mismatch|unexpected_evolution/.test(evolutionFailureReport(error).code)) await diagnose();
    throw error;
  }
  const apply0023Ms = Date.now() - started;
  assert.deepEqual([applied.migration, applied.appliedMigrations], ['applied', ['0023_member_attributes']]);
  assert.ok(Number(applied.preservedRows) >= PEOPLE);
  assert.equal(await journalRows(), 24);
  // ADD COLUMN with a constant default and NOT VALID constraints: no rewrite of members or securityAudit.
  assert.deepEqual(await relfilenodes(), nodes0021);
  assert.deepEqual(await memberColumns(), [...columns0021, 'userTier', 'jobTitle', 'areaId']);
  const validated = (
    await db.query(
      `SELECT conname,convalidated FROM pg_constraint WHERE conrelid='public.members'::regclass AND conname IN ('members_user_tier','members_job_title_length','members_area_owner') ORDER BY 1`,
    )
  ).rows;
  assert.deepEqual(
    validated.map(row => [row.conname, row.convalidated]),
    [
      ['members_area_owner', false],
      ['members_job_title_length', false],
      ['members_user_tier', false],
    ],
  );
  assert.equal(
    (
      await db.query(
        `SELECT count(*)::int AS n FROM members WHERE "userTier"<>'normal' OR "jobTitle" IS NOT NULL OR "areaId" IS NOT NULL`,
      )
    ).rows[0].n,
    0,
  );
  assert.equal((await run('audit', '0023')).migration, 'already_applied_no_changes');

  // The constraints act on new writes (inside a transaction that is rolled back).
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO "memberAreas" (id,"ownerId",name,"createdAt","updatedAt") VALUES ('rehearsal-area-a','rehearsal-owner-a','Operaciones',$1,$1)`,
      [now],
    );
    await client.query(
      `UPDATE members SET "areaId"='rehearsal-area-a',"userTier"='high',"jobTitle"=repeat('x',160) WHERE id='rehearsal-member-2'`,
    );
    for (const [sql, code] of [
      // An area of another workspace (member 1 is in workspace B).
      [`UPDATE members SET "areaId"='rehearsal-area-a' WHERE id='rehearsal-member-1'`, '23503'],
      [`UPDATE members SET "userTier"='vip' WHERE id='rehearsal-member-2'`, '23514'],
      [`UPDATE members SET "jobTitle"=repeat('x',161) WHERE id='rehearsal-member-2'`, '23514'],
      [
        `INSERT INTO "memberAreas" (id,"ownerId",name,"createdAt","updatedAt") VALUES ('rehearsal-area-b','rehearsal-owner-a','operaciones','${now}','${now}')`,
        '23505',
      ],
      [
        `INSERT INTO "memberAreas" (id,"ownerId",name,"createdAt","updatedAt") VALUES ('rehearsal-area-c','rehearsal-owner-a','','${now}','${now}')`,
        '23514',
      ],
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
  const fk = `ALTER TABLE members ${statementOf('members_area_owner')}`,
    tier = `ALTER TABLE members ${statementOf('members_user_tier')}`;
  for (const [change, undo, code] of [
    [
      ['ALTER TABLE members VALIDATE CONSTRAINT members_user_tier'],
      ['ALTER TABLE members DROP CONSTRAINT members_user_tier', tier],
      'unexpected_evolution_constraint_validation',
    ],
    [['ALTER TABLE members DROP CONSTRAINT members_area_owner'], [fk], 'evolution_constraint_missing'],
    [
      [
        'ALTER TABLE members DROP CONSTRAINT members_area_owner',
        fk.replace(' NOT VALID', ' ON DELETE CASCADE NOT VALID'),
      ],
      ['ALTER TABLE members DROP CONSTRAINT members_area_owner', fk],
      'evolution_constraint_definition_mismatch',
    ],
    [
      ['DROP INDEX member_areas_owner', 'CREATE INDEX member_areas_owner ON "memberAreas" ("ownerId")'],
      ['DROP INDEX member_areas_owner', indexStatementOf('member_areas_owner')],
      'evolution_index_definition_mismatch',
    ],
    [
      ['ALTER TABLE "memberAreas" ADD CONSTRAINT member_areas_extra CHECK (version < 1000000)'],
      ['ALTER TABLE "memberAreas" DROP CONSTRAINT member_areas_extra'],
      'unexpected_evolution_constraint',
    ],
    [
      [`ALTER TABLE members ALTER COLUMN "userTier" SET DEFAULT 'high'`],
      [`ALTER TABLE members ALTER COLUMN "userTier" SET DEFAULT 'normal'`],
      'evolution_added_column_schema_mismatch',
    ],
  ]) {
    for (const statement of change) await db.query(statement);
    await fails(run('audit', '0023'), code);
    for (const statement of undo) await db.query(statement);
    assert.equal((await run('audit', '0023')).migration, 'already_applied_no_changes', code);
  }
  assert.deepEqual(await relfilenodes(), nodes0021);
  return { people: PEOPLE, blockedMs, apply0022Ms, apply0023Ms, relfilenodeUnchanged: true };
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
  folder = await folderThrough0021();
  const db = new pg.Pool({ connectionString: target.toString(), max: 3 }),
    operator = new pg.Client({ connectionString: target.toString(), application_name: 'daybook-rehearsal-0023' });
  try {
    await migrate(drizzle({ client: db }), { migrationsFolder: folder });
    await operator.connect();
    console.log(JSON.stringify({ result: 'PASS', rehearsal: '0023', ...(await rehearse(db, operator)) }));
  } finally {
    await operator.end().catch(() => undefined);
    await db.end();
  }
} finally {
  if (folder) await rm(folder, { recursive: true, force: true });
  if (created) await admin.query('DROP DATABASE IF EXISTS daybook_ticket WITH (FORCE)');
  await admin.end();
}
