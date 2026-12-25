/**
 * I-1 (revisión F6 r1) — Medición del balance mensual. NO va en el CI ni en DATABASE_CHECKS: lo corre el coordinador a
 * mano, y solo sobre la base desechable del CI (la misma guarda de los check-*-database en modo CI: CI=true,
 * DAYBOOK_DATABASE_CI=1, 127.0.0.1 o localhost:5432, base y usuario daybook_db_ci, sin claves de envío):
 *
 *   CI=true DAYBOOK_DATABASE_CI=1 DATABASE_URL=postgres://daybook_db_ci:<clave>@127.0.0.1:5432/daybook_db_ci \
 *     node --import tsx scripts/measure-monthly-metrics.mjs
 *
 * Con DAYBOOK_MEASURE_SCALE=0.05 hace una pasada corta (2.000 tickets) para comprobar que el script corre.
 *
 * 1. Siembra con generate_series dos espacios ficticios del mismo tamaño: el medido y uno de ruido. Cada uno tiene
 *    30 agentes, un admin y un propietario, 40.000 tickets en 14 meses, 200.000 mensajes (solicitud, respuestas del
 *    cliente y del equipo, notas), 120.000 ticketEvents y las mediciones del SLA de los resueltos.
 * 2. Corre readMonthlyMetrics con 12 meses, como admin (equipo) y como agente (lo suyo), 5 veces cada uno después de
 *    una pasada de calentamiento, e imprime la mediana y el p95. También /api/metrics/agents (readAgentMetrics).
 * 3. Imprime EXPLAIN (ANALYZE, BUFFERS) de las sentencias principales del balance, capturadas tal como las ejecuta
 *    getMonthlyMetrics (mismo SQL y mismos valores).
 * 4. Comprueba que una escritura de ticket del mismo espacio (runOperation, que toma el bloqueo de trabajo y relee
 *    al miembro con FOR NO KEY UPDATE) no espera a la lectura:
 *    - carrera: la lectura de 12 meses y la escritura salen a la vez;
 *    - instantánea retenida: la lectura deja su transacción abierta HOLD segundos después de calcular; la escritura
 *      debe terminar antes de que cierre y en mucho menos que HOLD, y la lectura no debe tener otros bloqueos que
 *      AccessShareLock (pg_locks);
 *    - control: una transacción que sí toma el bloqueo de trabajo durante HOLD segundos hace esperar a la escritura,
 *      lo que prueba que la medición detecta una espera.
 * Al final borra todo lo sembrado (también si algo falla) y comprueba que no quedó nada.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { Database } from '../db/database.ts';
import { getPool } from '../db/index.ts';
import { parseMetricsQuery } from '../lib/agent-metrics-model.ts';
import { READ_SNAPSHOT_SQL, readAgentMetrics, readInSnapshot } from '../lib/metrics-snapshot.ts';
import { getMonthlyMetrics, readMonthlyMetrics } from '../lib/monthly-metrics.ts';
import { parseMonthlyMetricsQuery } from '../lib/monthly-metrics-model.ts';
import { lockTicket, recordEvent, runOperation, snapshotAccess } from '../lib/ticket-mutations.ts';
import { acquireTicketWorkLock } from '../lib/work-lock.ts';
import { databaseCheckCi } from './database-check-target.mjs';

assert.ok(
  databaseCheckCi(),
  'La medición siembra 480.000 filas: solo corre sobre la base desechable del CI (DAYBOOK_DATABASE_CI=1, localhost).',
);
const scale = Number(process.env.DAYBOOK_MEASURE_SCALE ?? '1');
assert.ok(Number.isFinite(scale) && scale > 0 && scale <= 4, 'DAYBOOK_MEASURE_SCALE va entre 0 y 4.');

const PREFIX = 'measure-monthly-';
const AGENTS = 30;
const TICKETS = Math.round(40_000 * scale);
/** 14 months, in days. */
const DAYS = 426;
const RUNS = 5;
/** Seconds the snapshot (or, in the control, the work lock) stays open while a write runs. */
const HOLD = 3;
const now = new Date();
const stamp = now.toISOString();
const run = randomUUID().slice(0, 8);
const spaces = ['main', 'noise'].map(name => {
  const prefix = `${PREFIX}${run}-${name}`;
  return { name, prefix, owner: prefix, org: `${prefix}-org` };
});
const owners = spaces.map(space => space.owner);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const database = new Database(pool);
const client = await pool.connect();

const iso = expression => `to_char((${expression}) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const elapsed = started => Number(process.hrtime.bigint() - started) / 1e6;
const round = value => Math.round(value * 10) / 10;
function summary(samples) {
  const sorted = [...samples].sort((a, b) => a - b),
    n = sorted.length;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  // Nearest rank: with 5 samples the p95 is the slowest one.
  return {
    runs: n,
    medianMs: round(median),
    p95Ms: round(sorted[Math.ceil(0.95 * n) - 1]),
    samplesMs: samples.map(round),
  };
}
const actor = (space, key, role) => ({
  organizationId: space.org,
  ownerId: space.owner,
  userId: `${space.prefix}-user-${key}`,
  role,
  member: { id: `${space.prefix}-${key}`, name: key, role, status: 'active' },
});
/** The tickets of one space with the agent who works them (the assignee, or a fixed agent when unassigned). */
const worked = `(SELECT t.id,t."ownerId",t.status,t."dueAt",t."createdAt"::timestamptz AS at,
    COALESCE(t."assigneeMemberId",$3||'-agent-'||(t.id % ${AGENTS})) AS agent FROM tickets t WHERE t."ownerId"=$1) t`;

async function cleanup(where, values) {
  for (const table of [
    'workspaceProfiles',
    'operations',
    'ticketSlaOutcomes',
    'ticketEvents',
    'messages',
    'tickets',
    'members',
    'organizations',
  ])
    await client.query(`DELETE FROM "${table}" WHERE ${where}`, values);
}

async function seed(space) {
  const started = process.hrtime.bigint();
  await client.query('BEGIN');
  const organization = [space.org, space.owner, `Medición ${space.name}`, stamp];
  await client.query('INSERT INTO organizations (id,"ownerId",name,"createdAt") VALUES ($1,$2,$3,$4)', organization);
  await client.query(
    `INSERT INTO members (id,"organizationId","ownerId","userId",name,email,role,status,"createdAt","updatedAt")
    SELECT $3||'-'||m.key,$2,$1,$3||'-user-'||m.key,m.name,$3||'-'||m.key||'@example.test',m.role,'active',$4,$4
    FROM (SELECT 'owner' AS key,'Propietaria ficticia' AS name,'owner' AS role
      UNION ALL SELECT 'admin','Admin ficticio','admin'
      UNION ALL SELECT 'agent-'||g,'Agente '||lpad(g::text,2,'0'),'agent' FROM generate_series(0,${AGENTS - 1}) g) m`,
    [space.owner, space.org, space.prefix, stamp],
  );
  // Without a workspace profile the quota trigger returns at once: the profile is created after the seed.
  await client.query(
    `WITH s AS (SELECT g,$4::timestamptz - random() * interval '${DAYS} days' AS at FROM generate_series(1,$2::int) g)
    INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,status,priority,
      assignee,"assigneeMemberId","createdAt","updatedAt","dueAt")
    SELECT $1,$3||'-ticket-'||g,'Medición '||g,'Cliente ficticio','cliente'||(g % 997)||'@example.test',
      (ARRAY['Soporte','Ventas','Terreno'])[1 + g % 3],
      CASE WHEN $4::timestamptz - at < interval '3 days' THEN 'open' WHEN g % 10 < 8 THEN 'resolved'
        WHEN g % 10 = 8 THEN 'closed' ELSE 'open' END,
      (ARRAY['normal','normal','high','urgent'])[1 + g % 4],'Agente',
      CASE WHEN g % 10 = 9 THEN NULL ELSE $3||'-agent-'||(g % ${AGENTS}) END,
      ${iso('at')},${iso('at')},${iso("at + interval '48 hours'")}
    FROM s`,
    [space.owner, TICKETS, space.prefix, stamp],
  );
  // Five messages a ticket: the request, the team's first reply, a client reply, an internal note, a later reply.
  await client.query(
    `INSERT INTO messages ("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt")
    SELECT t."ownerId",t.id,CASE WHEN m.role='client' THEN 'Cliente ficticio' ELSE 'Agente ficticio' END,
      m.member,m.role,'Contenido ficticio',m.kind,${iso('LEAST($2::timestamptz,t.at + m.delay)')}
    FROM ${worked} CROSS JOIN LATERAL (VALUES
      ('request','client',NULL::text,interval '0'),
      ('reply','agent',t.agent,random() * interval '8 hours'),
      ('reply','client',NULL,interval '8 hours' + random() * interval '24 hours'),
      ('note','agent',t.agent,random() * interval '48 hours'),
      ('reply','agent',t.agent,interval '32 hours' + random() * interval '40 hours')
    ) AS m(kind,role,member,delay)`,
    [space.owner, stamp, space.prefix],
  );
  // Three events a ticket: an assignment, a status change and a priority change.
  await client.query(
    `INSERT INTO "ticketEvents" (id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt")
    SELECT gen_random_uuid()::text,t."ownerId",t.id,t.agent,'Agente ficticio',e.action,e.before,e.after,
      ${iso('LEAST($2::timestamptz,t.at + e.delay)')}
    FROM ${worked} CROSS JOIN LATERAL (VALUES
      ('assignee',NULL::text,t.agent,interval '5 minutes' + random() * interval '1 hour'),
      ('status','open','resolved',interval '12 hours' + random() * interval '60 hours'),
      ('priority','normal','high',random() * interval '24 hours')
    ) AS e(action,before,after,delay)`,
    [space.owner, stamp, space.prefix],
  );
  // The SLA of the solved: 1 in 20 without an author, 1 in 25 without a measurement (historical coverage).
  await client.query(
    `INSERT INTO "ticketSlaOutcomes" (id,"ownerId","ticketId","actorMemberId","startedAt","dueAt","resolvedAt","customerCompanyId","policySnapshot")
    SELECT gen_random_uuid()::text,t."ownerId",t.id,CASE WHEN t.id % 20 = 0 THEN NULL ELSE t.agent END,${iso('t.at')},
      t."dueAt",${iso("LEAST($2::timestamptz,t.at + interval '2 hours' + random() * interval '96 hours')")},NULL,'{"medicion":true}'
    FROM ${worked} WHERE t.status IN ('resolved','closed') AND t.id % 25 <> 0`,
    [space.owner, stamp, space.prefix],
  );
  await client.query(
    `INSERT INTO "workspaceProfiles" ("workspaceId","ownerId",state,"brandName","limitsJson","createdAt","updatedAt")
    VALUES ($1,$2,'active',$3,'{}',$4,$4)`,
    [space.org, space.owner, `Medición ${space.name}`, stamp],
  );
  await client.query('COMMIT');
  const counts = (
    await client.query(
      `SELECT (SELECT count(*) FROM members WHERE "ownerId"=$1)::int AS members,
        (SELECT count(*) FROM tickets WHERE "ownerId"=$1)::int AS tickets,
        (SELECT count(*) FROM messages WHERE "ownerId"=$1)::int AS messages,
        (SELECT count(*) FROM "ticketEvents" WHERE "ownerId"=$1)::int AS "ticketEvents",
        (SELECT count(*) FROM "ticketSlaOutcomes" WHERE "ownerId"=$1)::int AS "ticketSlaOutcomes",
        (SELECT min("createdAt") FROM tickets WHERE "ownerId"=$1) AS "firstTicket"`,
      [space.owner],
    )
  ).rows[0];
  return { space: space.name, seedMs: round(elapsed(started)), ...counts };
}

/** A ticket write of the space: runOperation (ticket work lock, member FOR NO KEY UPDATE), a row update and an event. */
async function write(writer, ticketId) {
  const started = process.hrtime.bigint();
  const payload = { ticketId, run };
  await runOperation(
    writer,
    randomUUID(),
    'measure-monthly-write',
    payload,
    async (tx, fresh) => {
      await lockTicket(tx, fresh, ticketId);
      const at = new Date().toISOString();
      const values = [at, ticketId, fresh.ownerId];
      await tx.query('UPDATE tickets SET "updatedAt"=$1,version=version+1 WHERE id=$2 AND "ownerId"=$3', values);
      await recordEvent(tx, fresh, ticketId, 'measure', null, at);
      return { ticket: { id: ticketId } };
    },
    result => result,
    // F2 r4: runOperation requires its store; this write stores only the ticket id.
    result => result,
  );
  return elapsed(started);
}

/** The main statements of the monthly report, by a marker of their SQL. */
const MAIN_STATEMENTS = [
  ['AS "currentOpen"', 'agentMetricRows (por agente, N meses)'],
  ['AS "activeDays"', 'monthlyActivity (días con actividad)'],
  ['AS created', 'monthlyTotals (creados y resoluciones)'],
  ['AS "historicalResolvedWithoutMeasurement"', 'cobertura histórica'],
];

/** The statements of one monthly report, as getMonthlyMetrics runs them, each with its plan. */
async function explain(reader, query) {
  const explainer = await pool.connect();
  const calls = [];
  const name = sql => MAIN_STATEMENTS.find(([marker]) => sql.includes(marker))?.[1];
  try {
    await explainer.query('BEGIN');
    await explainer.query(READ_SNAPSHOT_SQL);
    const recording = { query: (sql, values) => (calls.push({ sql, values }), explainer.query(sql, values)) };
    await getMonthlyMetrics(recording, await snapshotAccess(recording, reader), query, now);
    const plans = [];
    for (const call of calls) {
      const label = name(call.sql);
      if (!label) continue;
      const plan = await explainer.query(`EXPLAIN (ANALYZE, BUFFERS) ${call.sql}`, call.values);
      plans.push({ label, text: plan.rows.map(row => row['QUERY PLAN']).join('\n') });
    }
    return { statements: calls.length, plans };
  } finally {
    await explainer.query('ROLLBACK').catch(() => undefined);
    explainer.release();
  }
}

const results = { result: 'FAIL', run, scale, postgres: null, seed: [], timings: {}, writes: {}, cleanup: null };
let failure = null;
try {
  results.postgres = (await client.query('SHOW server_version')).rows[0].server_version;
  // A run that crashed before its cleanup leaves rows with this prefix: on this disposable database, remove them.
  await cleanup('"ownerId" LIKE $1', [`${PREFIX}%`]);
  await client.query('SELECT setseed(0.42)');
  for (const space of spaces) results.seed.push(await seed(space));
  await client.query('ANALYZE members, tickets, messages, "ticketEvents", "ticketSlaOutcomes"');
  console.log('# Siembra\n', JSON.stringify(results.seed, null, 2));

  const [main] = spaces;
  const admin = actor(main, 'admin', 'admin'),
    reader = actor(main, 'agent-0', 'agent'),
    otherAgent = actor(main, 'agent-1', 'agent');
  const twelve = parseMonthlyMetricsQuery(new URLSearchParams('months=12'), now);
  const period = parseMetricsQuery(new URLSearchParams(), now);

  // 2. Times: one warm-up pass, then RUNS timed passes of each read.
  const reads = {
    'monthly-12m-admin': () => readMonthlyMetrics(admin, twelve, now, database),
    'monthly-12m-agent': () => readMonthlyMetrics(reader, twelve, now, database),
    'agents-30d-admin': () => readAgentMetrics(admin, period, now, database),
  };
  for (const [label, read] of Object.entries(reads)) {
    const report = await read();
    if (label.startsWith('monthly')) {
      assert.equal(report.balance.length, 12);
      const people = report.balance.map(month => month.agents.map(row => row.memberId));
      if (label.endsWith('agent'))
        assert.ok(
          people.every(ids => ids.join() === reader.member.id),
          'solo lo suyo',
        );
      else assert.equal(people.at(-2).length, AGENTS + 2, 'el equipo completo, sin el ruido');
      assert.ok(!JSON.stringify(report).includes(spaces[1].prefix), 'nada del espacio de ruido');
    }
    const samples = [];
    for (let index = 0; index < RUNS; index++) {
      const started = process.hrtime.bigint();
      await read();
      samples.push(elapsed(started));
    }
    results.timings[label] = summary(samples);
  }
  console.log('# Tiempos (ms)\n', JSON.stringify(results.timings, null, 2));

  // 3. Plans.
  for (const [label, who] of [
    ['admin, 12 meses', admin],
    ['agente, 12 meses', reader],
  ]) {
    const { statements, plans } = await explain(who, twelve);
    console.log(`# EXPLAIN (ANALYZE, BUFFERS): ${label} — ${statements} sentencias en la transacción`);
    for (const plan of plans) console.log(`## ${plan.label}\n${plan.text}\n`);
  }

  // 4. Writes of the same space during the read.
  async function ticketOf(member) {
    const { rows } = await client.query(
      `SELECT id FROM tickets WHERE "ownerId"=$1 AND "assigneeMemberId"=$2 AND status='open' ORDER BY id LIMIT 1`,
      [main.owner, member],
    );
    return rows[0].id;
  }
  const ownTicket = await ticketOf(reader.member.id),
    otherTicket = await ticketOf(otherAgent.member.id);
  const alone = [];
  for (let index = 0; index < RUNS; index++) alone.push(await write(otherAgent, otherTicket));
  results.writes.alone = summary(alone);

  // a) Race: the 12-month read of the admin and a write leave together.
  const race = [];
  for (let index = 0; index < RUNS; index++) {
    const started = process.hrtime.bigint();
    let readMs = 0;
    const reading = readMonthlyMetrics(admin, twelve, now, database).then(() => (readMs = elapsed(started)));
    const writeMs = await write(otherAgent, otherTicket);
    await reading;
    race.push({ readMs: round(readMs), writeMs: round(writeMs), writeFinishedFirst: writeMs < readMs });
  }
  results.writes.race = { ...summary(race.map(item => item.writeMs)), detail: race };

  // b) Held snapshot: the read keeps its transaction open HOLD seconds after computing; the agent who reads and
  // another agent both write meanwhile. Neither may wait, and the read holds only AccessShareLock.
  const held = {};
  for (const [label, writer, ticketId] of [
    ['same-agent', reader, ownTicket],
    ['other-agent', otherAgent, otherTicket],
  ]) {
    let computed, pid;
    const ready = new Promise(resolve => (computed = resolve));
    let closed = false;
    const reading = readInSnapshot(database, reader, async (tx, fresh) => {
      await getMonthlyMetrics(tx, fresh, twelve, now);
      pid = (await tx.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      computed();
      await tx.query('SELECT pg_sleep($1)', [HOLD]);
    }).then(() => (closed = true));
    await ready;
    const writeMs = await write(writer, ticketId);
    const readerOpen = !closed;
    const { rows: locks } = await client.query(
      'SELECT locktype,mode,granted FROM pg_locks WHERE pid=$1 ORDER BY locktype,mode',
      [pid],
    );
    await reading;
    const blocking = locks.filter(lock => !(lock.mode === 'AccessShareLock' || lock.locktype === 'virtualxid'));
    held[label] = { writeMs: round(writeMs), readerStillOpen: readerOpen, readerLocks: locks.length, blocking };
    assert.equal(readerOpen, true, `${label}: la escritura terminó con la instantánea aún abierta`);
    assert.ok(writeMs < (HOLD * 1000) / 2, `${label}: la escritura no esperó a la lectura (${round(writeMs)} ms)`);
    assert.deepEqual(blocking, [], `${label}: la lectura solo tiene AccessShareLock`);
  }
  results.writes.heldSnapshot = held;

  // c) Control: the old way, a transaction that takes the ticket work lock for HOLD seconds. The write must wait.
  let locked;
  const lockedReady = new Promise(resolve => (locked = resolve));
  const holding = database.transaction(async tx => {
    await acquireTicketWorkLock(tx, main.owner);
    locked();
    await tx.query('SELECT pg_sleep($1)', [HOLD]);
  });
  await lockedReady;
  const waitedMs = await write(otherAgent, otherTicket);
  await holding;
  results.writes.controlWithWorkLock = { writeMs: round(waitedMs) };
  assert.ok(
    waitedMs >= HOLD * 1000 * 0.8,
    `control: con el bloqueo de trabajo la escritura espera (${round(waitedMs)} ms)`,
  );
  console.log('# Escrituras del mismo espacio (ms)\n', JSON.stringify(results.writes, null, 2));
  results.result = 'PASS';
} catch (error) {
  failure = error;
} finally {
  await client.query('ROLLBACK').catch(() => undefined);
  try {
    await cleanup('"ownerId"=ANY($1::text[])', [owners]);
    const left = (
      await client.query(
        `SELECT (SELECT count(*) FROM tickets WHERE "ownerId"=ANY($1::text[]))
          + (SELECT count(*) FROM messages WHERE "ownerId"=ANY($1::text[]))
          + (SELECT count(*) FROM "ticketEvents" WHERE "ownerId"=ANY($1::text[]))
          + (SELECT count(*) FROM members WHERE "ownerId"=ANY($1::text[]))
          + (SELECT count(*) FROM organizations WHERE "ownerId"=ANY($1::text[])) AS n`,
        [owners],
      )
    ).rows[0].n;
    results.cleanup = { fixturesRemaining: Number(left) };
    if (Number(left) !== 0) failure ??= new Error(`Quedaron ${left} filas sembradas.`);
  } catch (error) {
    failure ??= error;
  }
  client.release();
  await pool.end();
  await getPool().end();
  if (failure) results.result = 'FAIL';
  console.log(JSON.stringify({ ...results, error: failure ? String(failure.message) : undefined }));
  if (failure) {
    console.error(failure);
    process.exitCode = 1;
  }
}
