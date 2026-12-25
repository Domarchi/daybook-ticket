/**
 * F6 — Balance mensual y desempeño por agente (GET /api/metrics/monthly). Sin base: validación de la consulta, meses
 * de Santiago (cambio de hora y medianoche de fin de mes), mes sin datos, cuadre con getAgentMetrics y permisos. La
 * versión con PostgreSQL real está en scripts/check-agent-metrics-database.mjs y en el canario de aislamiento.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { PoolClient } from 'pg';
import type { AccessContext } from '../lib/access';
import { agentMetricRows, getAgentMetrics } from '../lib/agent-metrics';
import { MetricsQueryError, parseMetricsQuery, type AgentMetric } from '../lib/agent-metrics-model';
import type { Database } from '../db/database';
import { readAgentMetrics } from '../lib/metrics-snapshot';
import { getMonthlyMetrics, readMonthlyMetrics } from '../lib/monthly-metrics';
import { parseMonthlyMetricsQuery, periodIndexOf, shiftMonth } from '../lib/monthly-metrics-model';
import { WORKSPACE_ROUTE_REGISTRY } from '../lib/workspace-route-registry';
import { TENANT_ISOLATION_MANIFEST } from './tenant-isolation-manifest';

const now = new Date('2026-11-04T19:00:00.000Z');
const params = (query: string) => new URLSearchParams(query);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

type Call = { sql: string; values: unknown[] };
/** A transaction that answers each statement by what it reads, and records what was asked. */
function fakeTx(answer: (call: Call) => unknown[] = () => []) {
  const calls: Call[] = [];
  const tx = {
    query: async (sql: string, values: unknown[] = []) => {
      const call = { sql, values };
      calls.push(call);
      const rows = answer(call);
      return { rows, rowCount: rows.length };
    },
  } as unknown as PoolClient;
  return { tx, calls };
}
const isAgentRows = (call: Call) => call.sql.includes('AS "currentOpen"');
const isTotals = (call: Call) => call.sql.includes('AS "unattributedResolutions"') && call.sql.includes('AS created');
const isActivity = (call: Call) => call.sql.includes('AS "activeDays"');
/** The agent statement answers for every month of its bounds ($3, $4) at once, each row with its 1-based month `n`. */
const perMonth = (call: Call, rows: AgentMetric[]) =>
  (call.values[2] as string[]).flatMap((_, index) => rows.map(item => ({ ...item, n: index + 1 })));

function access(role: string, id = `${role}-1`): AccessContext {
  const member = { id, name: id, role, status: 'active' };
  return { organizationId: 'org', ownerId: 'owner', userId: `user-${id}`, role, member } as unknown as AccessContext;
}

const row = (memberId: string, extra: Partial<AgentMetric> = {}): AgentMetric => ({
  memberId,
  name: memberId,
  role: 'agent',
  status: 'active',
  currentOpen: 0,
  publicReplies: 0,
  firstResponseCount: 0,
  averageFirstResponseHours: null,
  resolutions: 0,
  measurableResolutions: 0,
  averageResolutionHours: null,
  slaMet: 0,
  slaBreached: 0,
  slaCompliancePercent: null,
  ...extra,
});

test('la consulta mensual acepta from=YYYY-MM y months=1..12, con 6 meses por omisión', () => {
  const query = parseMonthlyMetricsQuery(params('from=2026-06&months=6'), now);
  assert.equal(query.from, '2026-06');
  assert.equal(query.months, 6);
  assert.deepEqual(
    query.periods.map(period => period.month),
    ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
  );
  // The running month ends today (Santiago), like the period filter, which refuses future dates.
  assert.equal(query.periods[5].from, '2026-11-01');
  assert.equal(query.periods[5].to, '2026-11-04');
  const fallback = parseMonthlyMetricsQuery(params(''), now);
  assert.equal(fallback.months, 6);
  assert.equal(fallback.from, '2026-06');
  assert.equal(parseMonthlyMetricsQuery(params('months=12'), now).from, '2025-12');
  assert.equal(parseMonthlyMetricsQuery(params('from=2026-11&months=1'), now).periods.length, 1);
  assert.equal(parseMonthlyMetricsQuery(params('includeTests=true'), now).periods[0].includeTests, true);
  for (const input of [
    'from=2026-13',
    'from=2026-00',
    'from=26-01',
    'from=2026-1',
    'from=2026-06-01',
    'from=',
    'months=0',
    'months=13',
    'months=1.5',
    'months=06',
    'months=-1',
    'months=abc',
    'months=',
    // A range that reaches past the running month.
    'from=2026-10&months=3',
    'from=2027-01&months=1',
    'from=2026-06&from=2026-07',
    'includeTests=yes',
    'ownerId=other',
    'companyId=6f1b8a52-0000-4000-8000-000000000000',
  ])
    assert.throws(() => parseMonthlyMetricsQuery(params(input), now), MetricsQueryError, input);
});

test('los meses son de Santiago: el cambio de hora y la medianoche de fin de mes caen en su mes', () => {
  const october = parseMonthlyMetricsQuery(params('from=2026-10&months=1'), now).periods[0];
  assert.equal(october.fromInstant, '2026-10-01T03:00:00.000Z');
  assert.equal(october.untilInstant, '2026-11-01T03:00:00.000Z');
  // Solved at 23:30 on 31 October in Santiago: already November in UTC, still October here.
  const lateOctober = '2026-11-01T02:30:00.000Z';
  assert.equal(periodIndexOf([october], lateOctober), 0);
  assert.equal(periodIndexOf([october], '2026-11-01T03:00:00.000Z'), -1, 'local midnight starts November');
  // Winter (UTC-4): 23:30 on 31 July is 03:30 UTC; August starts at 04:00 UTC.
  const winter = parseMonthlyMetricsQuery(params('from=2026-07&months=2'), now).periods;
  assert.equal(winter[0].untilInstant, '2026-08-01T04:00:00.000Z');
  assert.equal(winter[1].fromInstant, '2026-08-01T04:00:00.000Z');
  assert.equal(periodIndexOf(winter, '2026-08-01T03:30:00.000Z'), 0);
  assert.equal(periodIndexOf(winter, '2026-08-01T04:00:00.000Z'), 1);
  // The two clock changes of 2026 fall inside April and September.
  const april = parseMonthlyMetricsQuery(params('from=2026-04&months=1'), now).periods[0];
  assert.deepEqual([april.fromInstant, april.untilInstant], ['2026-04-01T03:00:00.000Z', '2026-05-01T04:00:00.000Z']);
  const september = parseMonthlyMetricsQuery(params('from=2026-09&months=1'), now).periods[0];
  assert.deepEqual(
    [september.fromInstant, september.untilInstant],
    ['2026-09-01T04:00:00.000Z', '2026-10-01T03:00:00.000Z'],
  );
  // Each month is exactly the period filter of getAgentMetrics for that month (same parser, same instants).
  assert.deepEqual(
    { ...october, month: undefined },
    { ...parseMetricsQuery(params('from=2026-10-01&to=2026-10-31'), now), month: undefined },
  );
  // At 02:30 UTC on 1 November it is still 31 October in Santiago: November is a future month.
  const lateNight = new Date(lateOctober);
  assert.equal(parseMonthlyMetricsQuery(params(''), lateNight).periods.at(-1)!.month, '2026-10');
  assert.throws(() => parseMonthlyMetricsQuery(params('from=2026-11&months=1'), lateNight), MetricsQueryError);
  assert.equal(shiftMonth('2026-11', 2), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

test('un mes sin datos devuelve ceros, no un error', async () => {
  const { tx } = fakeTx(call => (isAgentRows(call) ? perMonth(call, [row('agent-1')]) : []));
  const report = await getMonthlyMetrics(
    tx,
    access('admin'),
    parseMonthlyMetricsQuery(params('from=2026-09&months=2'), now),
    now,
  );
  assert.equal(report.scope, 'team');
  assert.equal(report.timeZone, 'America/Santiago');
  assert.equal(report.balance.length, 2);
  for (const month of report.balance) {
    assert.equal(month.created, 0);
    assert.equal(month.resolutions, 0);
    assert.equal(month.slaMet, 0);
    assert.equal(month.slaBreached, 0);
    assert.equal(month.slaCompliancePercent, null, 'sin resoluciones no hay porcentaje inventado');
    assert.equal(month.unattributedResolutions, 0);
    assert.deepEqual(
      month.agents.map(agent => [agent.memberId, agent.activeDays]),
      [['agent-1', 0]],
    );
  }
  assert.deepEqual(report.coverage, { historicalResolvedWithoutMeasurement: 0 });
});

test('el balance de un mes cuadra con getAgentMetrics: la misma consulta, los mismos valores, las mismas filas', async () => {
  const rows = [
    row('admin-1', { role: 'admin', publicReplies: 4, resolutions: 2, slaMet: 1, slaBreached: 1 }),
    row('agent-1', { publicReplies: 7, firstResponseCount: 2, averageFirstResponseHours: 1.5, resolutions: 3 }),
  ];
  const coverage = {
    unknownPublicReplies: 0,
    unknownFirstResponseTickets: 0,
    unattributedResolutions: 1,
    historicalResolvedWithoutMeasurement: 5,
  };
  const totalsRow = { n: 1, created: 9, resolutions: 6, slaMet: 4, slaBreached: 2, unattributedResolutions: 1 };
  const answer = (call: Call): unknown[] => {
    if (isAgentRows(call)) return perMonth(call, rows);
    if (isTotals(call)) return [totalsRow];
    if (isActivity(call)) return [{ n: 1, memberId: 'agent-1', activeDays: 3 }];
    if (call.sql.includes('AS "historicalResolvedWithoutMeasurement"')) return [coverage];
    return [];
  };
  const period = fakeTx(answer);
  const legacy = await getAgentMetrics(
    period.tx,
    access('admin'),
    parseMetricsQuery(params('from=2026-10-01&to=2026-10-31'), now),
    now,
  );
  const monthly = fakeTx(answer);
  const report = await getMonthlyMetrics(
    monthly.tx,
    access('admin'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1'), now),
    now,
  );
  const legacyCall = period.calls.find(isAgentRows)!,
    monthlyCall = monthly.calls.find(isAgentRows)!;
  assert.equal(monthlyCall.sql, legacyCall.sql, 'una sola consulta por agente, compartida');
  assert.deepEqual(monthlyCall.values, legacyCall.values);
  const [october] = report.balance;
  assert.deepEqual(
    october.agents.map(({ activeDays, ...rest }) => (assert.equal(typeof activeDays, 'number'), rest)),
    legacy.agents,
  );
  assert.deepEqual(
    october.agents.map(agent => [agent.memberId, agent.activeDays]),
    [
      ['admin-1', 0],
      ['agent-1', 3],
    ],
  );
  assert.deepEqual(
    [october.created, october.resolutions, october.slaMet, october.slaBreached, october.unattributedResolutions],
    [9, 6, 4, 2, 1],
  );
  assert.equal(Math.round(october.slaCompliancePercent! * 100) / 100, 66.67);
  assert.equal(
    report.coverage.historicalResolvedWithoutMeasurement,
    legacy.coverage.historicalResolvedWithoutMeasurement,
    'la cobertura histórica es la misma cifra que la de getAgentMetrics',
  );
  assert.equal(october.unattributedResolutions, legacy.coverage.unattributedResolutions);
  // The month bounds go to PostgreSQL as the same instants the period filter uses.
  const totals = monthly.calls.find(isTotals)!;
  assert.deepEqual(totals.values.slice(0, 3), ['owner', ['2026-10-01T03:00:00.000Z'], ['2026-11-01T03:00:00.000Z']]);
});

test('cada sentencia del balance filtra por el "ownerId" del contexto y por pruebas como las métricas', async () => {
  const { tx, calls } = fakeTx();
  await getMonthlyMetrics(tx, access('owner'), parseMonthlyMetricsQuery(params('months=3'), now), now);
  assert.ok(calls.length >= 3);
  for (const call of calls) {
    assert.match(call.sql, /"ownerId"=\$1/, call.sql.slice(0, 60));
    assert.equal(call.values[0], 'owner');
  }
  assert.equal(calls.filter(isAgentRows).length, 1, 'una sola lectura por agente para los tres meses');
});

test('I-1: el número de sentencias no depende de los meses pedidos y cada mes recibe sus propias filas', async () => {
  const count = async (months: number, role = 'admin') => {
    const { tx, calls } = fakeTx();
    await getMonthlyMetrics(tx, access(role), parseMonthlyMetricsQuery(params(`months=${months}`), now), now);
    return calls.length;
  };
  for (const role of ['admin', 'agent']) {
    const one = await count(1, role);
    assert.equal(await count(6, role), one, role);
    assert.equal(await count(12, role), one, role);
  }
  // Twelve months in one statement: the bounds go as two arrays and every row comes back with its month.
  const query = parseMonthlyMetricsQuery(params('months=12'), now);
  const byIndex = (call: Call) =>
    (call.values[2] as string[]).map((_, index) => ({ ...row('agent-1', { publicReplies: index + 1 }), n: index + 1 }));
  const { tx, calls } = fakeTx(call => (isAgentRows(call) ? byIndex(call) : []));
  const report = await getMonthlyMetrics(tx, access('admin'), query, now);
  const [agentCall] = calls.filter(isAgentRows);
  assert.deepEqual(agentCall.values.slice(2, 4), [
    query.periods.map(period => period.fromInstant),
    query.periods.map(period => period.untilInstant),
  ]);
  assert.deepEqual(
    report.balance.map(month => month.agents.map(agent => agent.publicReplies)),
    query.periods.map((_, index) => [index + 1]),
  );
  // The month index stays inside: the rows are exactly those of getAgentMetrics, plus activeDays.
  for (const month of report.balance) for (const agent of month.agents) assert.equal('n' in agent, false);
});

test('I-1: una lectura de varios meses exige los mismos filtros en todos', async () => {
  const [october, november] = parseMonthlyMetricsQuery(params('from=2026-10&months=2'), now).periods;
  const { tx, calls } = fakeTx();
  for (const mixed of [
    [october, { ...november, includeTests: true }],
    [october, { ...november, companyId: '6f1b8a52-0000-4000-8000-000000000000' }],
  ])
    await assert.rejects(agentMetricRows(tx, access('admin'), mixed, null), /mismos filtros/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await agentMetricRows(tx, access('admin'), [], null), []);
  assert.equal(calls.length, 0);
});

test('memberId es opcional, único y con formato de id; vacío o repetido es 400', () => {
  assert.equal(parseMonthlyMetricsQuery(params('months=2'), now).memberId, undefined);
  assert.equal(parseMonthlyMetricsQuery(params('months=2&memberId=agent-2'), now).memberId, 'agent-2');
  for (const input of [
    'memberId=',
    'memberId=a%20b',
    "memberId=x'--",
    'memberId=a&memberId=b',
    `memberId=${'a'.repeat(129)}`,
  ])
    assert.throws(() => parseMonthlyMetricsQuery(params(input), now), MetricsQueryError, input);
});

/** What a self scope transaction answers: two people in the agent statement, whatever the filter says. */
function selfAnswer(call: Call): unknown[] {
  if (isAgentRows(call))
    return perMonth(call, [
      row('agent-1', { publicReplies: 3, resolutions: 2, slaMet: 1, slaBreached: 1 }),
      row('agent-2', { publicReplies: 9, resolutions: 5, slaMet: 5 }),
    ]);
  if (isActivity(call))
    return [
      { n: 1, memberId: 'agent-1', activeDays: 4 },
      { n: 1, memberId: 'agent-2', activeDays: 8 },
    ];
  if (call.sql.includes('AS "historicalResolvedWithoutMeasurement"'))
    return [{ historicalResolvedWithoutMeasurement: 1 }];
  if (isTotals(call)) return [{ n: 1, created: 40, resolutions: 30, slaMet: 20, slaBreached: 10 }];
  if (call.sql.includes('FROM members m WHERE')) return call.values[0] === 'agent-2' ? [{ id: 'agent-2' }] : [];
  return [];
}

test('el agente ve solo su propia fila aunque pida el memberId de otra persona', async () => {
  const { tx, calls } = fakeTx(selfAnswer);
  const query = parseMonthlyMetricsQuery(params('from=2026-10&months=1&memberId=agent-2'), now);
  const report = await getMonthlyMetrics(tx, access('agent', 'agent-1'), query, now);
  assert.equal(report.scope, 'self');
  assert.equal(report.memberId, 'agent-1');
  const [october] = report.balance;
  assert.deepEqual(
    october.agents.map(agent => [agent.memberId, agent.publicReplies, agent.activeDays]),
    [['agent-1', 3, 4]],
  );
  // The month is the agent's own: no team totals, no created tickets, no unattributed resolutions.
  assert.deepEqual(
    [october.created, october.resolutions, october.slaMet, october.slaBreached, october.unattributedResolutions],
    [null, 2, 1, 1, null],
  );
  assert.equal(october.slaCompliancePercent, 50);
  assert.equal(JSON.stringify(report).includes('agent-2'), false, 'nada de la otra persona en la respuesta');
  // Every read is filtered to the agent in SQL, the requested id never reaches PostgreSQL and the totals are not read.
  assert.equal(calls.filter(isTotals).length, 0);
  const lookups = calls.filter(call => call.sql.includes('FROM members m WHERE'));
  assert.equal(lookups.length, 0, 'el memberId pedido por un agente no se busca');
  assert.equal(calls.filter(isAgentRows)[0].values[6], 'agent-1');
  assert.equal(calls.find(isActivity)!.values[4], 'agent-1');
  const historical = calls.find(call => call.sql.includes('AS "historicalResolvedWithoutMeasurement"'))!;
  assert.match(historical.sql, /t\."assigneeMemberId"=\$3/);
  assert.equal(historical.values[2], 'agent-1');
  for (const call of calls) assert.equal(call.values.includes('agent-2'), false, call.sql.slice(0, 60));
});

test('sin memberId el agente también recibe solo lo suyo; el admin elige a una persona del espacio', async () => {
  const own = fakeTx(selfAnswer);
  const self = await getMonthlyMetrics(
    own.tx,
    access('agent', 'agent-1'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1'), now),
    now,
  );
  assert.equal(self.scope, 'self');
  assert.deepEqual(
    self.balance[0].agents.map(agent => agent.memberId),
    ['agent-1'],
  );
  const admin = fakeTx(selfAnswer);
  const member = await getMonthlyMetrics(
    admin.tx,
    access('admin', 'admin-1'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1&memberId=agent-2'), now),
    now,
  );
  assert.equal(member.scope, 'member');
  assert.equal(member.memberId, 'agent-2');
  assert.deepEqual(
    member.balance[0].agents.map(agent => [agent.memberId, agent.activeDays]),
    [['agent-2', 8]],
  );
  const lookup = admin.calls.find(call => call.sql.includes('FROM members m WHERE'))!;
  assert.deepEqual(lookup.values, ['agent-2', 'owner', 'org']);
  assert.equal(admin.calls.filter(isTotals).length, 0);
  // The admin's own id is their own view.
  const mine = fakeTx(selfAnswer);
  const ownAdmin = await getMonthlyMetrics(
    mine.tx,
    access('admin', 'admin-1'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1&memberId=admin-1'), now),
    now,
  );
  assert.equal(ownAdmin.scope, 'self');
});

test('un memberId que no es de este espacio es 400 para el admin, sin leer métricas', async () => {
  const { tx, calls } = fakeTx(selfAnswer);
  await assert.rejects(
    getMonthlyMetrics(
      tx,
      access('owner', 'owner-1'),
      parseMonthlyMetricsQuery(params('from=2026-10&months=1&memberId=other-space'), now),
      now,
    ),
    error => (error as { status?: number }).status === 400,
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /"ownerId"=\$2 AND m\."organizationId"=\$3/);
});

test('un cliente o un perfil desconocido recibe 403 antes de cualquier consulta', async () => {
  for (const role of ['client', 'operator']) {
    const { tx, calls } = fakeTx();
    await assert.rejects(
      getMonthlyMetrics(tx, access(role), parseMonthlyMetricsQuery(params(''), now), now),
      error => (error as { status?: number }).status === 403,
      role,
    );
    assert.equal(calls.length, 0, role);
  }
});

test('la ruta valida con 400, exige sesión del espacio y está en el registro y en el manifiesto', () => {
  const route = read('app/api/metrics/monthly/route.ts');
  assert.match(route, /await requireAccess\(request\)/);
  assert.match(route, /if \(error instanceof MetricsQueryError\) throw new ApiError\(400, error\.message\);/);
  assert.match(route, /readMonthlyMetrics\(/);
  assert.match(route, /requireStaff\(await requireAccess\(request\)\)/);
  assert.doesNotMatch(route, /requireAdmin/);
  // I-1 (revisión r1): a read never takes the ticket work lock that every ticket write takes.
  for (const file of ['lib/monthly-metrics.ts', 'lib/metrics-snapshot.ts', 'app/api/metrics/agents/route.ts'])
    assert.doesNotMatch(read(file), /acquireTicketWorkLock|lockAccess\(/, file);
  assert.match(read('lib/monthly-metrics.ts'), /readInSnapshot\(database, access,/);
  const agentsRoute = read('app/api/metrics/agents/route.ts');
  assert.match(agentsRoute, /requireAdmin\(await requireAccess\(request\)\)/);
  assert.match(agentsRoute, /json\(await readAgentMetrics\(access, period\)\)/);
  const dispatched = WORKSPACE_ROUTE_REGISTRY.find(item => item.pattern.test('metrics/monthly'));
  assert.equal(typeof (dispatched?.handlers as { GET?: unknown } | undefined)?.GET, 'function');
  assert.deepEqual(TENANT_ISOLATION_MANIFEST['metrics/monthly'], { class: 'workspace', cases: ['monthly-metrics'] });
});

/**
 * I-1 (revisión r1): the two metrics reads run in a REPEATABLE READ READ ONLY snapshot, with no lock a writer could
 * wait on (neither the ticket work lock, nor a row lock, nor the shared advisory locks of lockAccess), and still
 * decide with the actor re-read in that same snapshot, never with the role of the request.
 */
const LOCKS = /pg_advisory|FOR (NO KEY )?UPDATE|FOR (KEY )?SHARE|LOCK TABLE/i;
function snapshotDatabase(member: Record<string, unknown> | null, answer: (call: Call) => unknown[] = () => []) {
  const { tx, calls } = fakeTx(call => {
    if (call.sql.includes('SELECT * FROM members WHERE')) return member ? [member] : [];
    if (call.sql.includes('LEFT JOIN "workspaceProfiles"')) return [{ id: 'org', state: 'active' }];
    if (call.sql.includes('FROM "authUser" u')) return [{ twoFactorEnabled: false, requireStaffMfa: false }];
    return answer(call);
  });
  let transactions = 0;
  const database = {
    transaction: async <T>(work: (client: PoolClient) => Promise<T>) => (transactions++, work(tx)),
  } as unknown as Database;
  return { database, calls, transactions: () => transactions };
}
const memberRow = (role: string, id = `${role}-1`) => ({ id, name: id, role, status: 'active', email: `${id}@x.test` });
const withSession = (context: AccessContext) => ({ ...context, sessionId: 'session-1' }) as AccessContext;

test('el balance mensual se lee en una instantánea de solo lectura, sin bloqueo de escritura', async () => {
  const { database, calls, transactions } = snapshotDatabase(memberRow('admin'));
  await readMonthlyMetrics(
    withSession(access('admin')),
    parseMonthlyMetricsQuery(params('months=12'), now),
    now,
    database,
  );
  assert.equal(transactions(), 1);
  assert.equal(calls[0].sql, 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  // The actor is re-read first, in the snapshot: its role, its workspace and its session decide the read.
  assert.match(calls[1].sql, /^SELECT \* FROM members WHERE id=\$1 AND "ownerId"=\$2 AND "organizationId"=\$3/);
  assert.deepEqual(calls[1].values, ['admin-1', 'owner', 'org', 'user-admin-1']);
  assert.ok(calls.some(call => call.sql.includes('LEFT JOIN "workspaceProfiles"')));
  assert.ok(calls.some(call => call.sql.includes('FROM "authUser" u')));
  for (const call of calls) assert.doesNotMatch(call.sql, LOCKS, call.sql.slice(0, 80));
});

test('en la instantánea decide el rol releído: un admin degradado a agente recibe solo lo suyo', async () => {
  const { database, calls } = snapshotDatabase(memberRow('agent', 'admin-1'), selfAnswer);
  const report = await readMonthlyMetrics(
    access('admin'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1&memberId=agent-2'), now),
    now,
    database,
  );
  assert.equal(report.scope, 'self');
  assert.equal(report.memberId, 'admin-1');
  assert.equal(calls.filter(isTotals).length, 0);
  // Revoked or gone (no active row in the snapshot): 403, and nothing else is read.
  const gone = snapshotDatabase(null);
  await assert.rejects(
    readMonthlyMetrics(access('admin'), parseMonthlyMetricsQuery(params(''), now), now, gone.database),
    error => (error as { status?: number }).status === 403,
  );
  assert.equal(gone.calls.length, 2);
  // A member re-read as a client: 403 before any metric.
  const client = snapshotDatabase(memberRow('client', 'admin-1'));
  await assert.rejects(
    readMonthlyMetrics(access('admin'), parseMonthlyMetricsQuery(params(''), now), now, client.database),
    error => (error as { status?: number }).status === 403,
  );
  assert.equal(client.calls.filter(isAgentRows).length, 0);
});

test('/api/metrics/agents usa la misma instantánea, sin bloqueo, y conserva la forma de su respuesta', async () => {
  const company = '6f1b8a52-0000-4000-8000-000000000000';
  const coverage = {
    unknownPublicReplies: 0,
    unknownFirstResponseTickets: 0,
    unattributedResolutions: 0,
    historicalResolvedWithoutMeasurement: 0,
  };
  const { database, calls } = snapshotDatabase(memberRow('owner'), call => {
    if (call.sql.includes('FROM "customerCompanies"')) return [{ id: company }];
    if (isAgentRows(call)) return [{ ...row('agent-1'), n: 1 }];
    if (call.sql.includes('AS "historicalResolvedWithoutMeasurement"')) return [coverage];
    return [];
  });
  const period = parseMetricsQuery(params(`from=2026-10-01&to=2026-10-31&companyId=${company}`), now);
  const report = await readAgentMetrics(withSession(access('owner')), period, now, database);
  assert.equal(calls[0].sql, 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  for (const call of calls) assert.doesNotMatch(call.sql, LOCKS, call.sql.slice(0, 80));
  // The mobile app reads this response: same keys as before, and no internal month index on the rows.
  assert.deepEqual(Object.keys(report), ['period', 'generatedAt', 'agents', 'coverage']);
  assert.deepEqual(report.agents, [row('agent-1')]);
  assert.deepEqual(report.coverage, coverage);
  assert.equal(report.period.timeZone, 'America/Santiago');
  // An admin re-read as an agent: 403, before any metric.
  const demoted = snapshotDatabase(memberRow('agent', 'owner-1'));
  await assert.rejects(
    readAgentMetrics(access('owner'), period, now, demoted.database),
    error => (error as { status?: number }).status === 403,
  );
  assert.equal(demoted.calls.filter(isAgentRows).length, 0);
});

test('F2: «Prioridad bajada» cuenta las resoluciones con prioridad final menor que la inicial, solo para el equipo', async () => {
  const totalsRow = {
    n: 1,
    created: 9,
    resolutions: 6,
    slaMet: 4,
    slaBreached: 2,
    unattributedResolutions: 1,
    loweredPriority: 2,
  };
  const team = fakeTx(call => (isTotals(call) ? [totalsRow] : isAgentRows(call) ? perMonth(call, []) : []));
  const report = await getMonthlyMetrics(
    team.tx,
    access('admin'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1'), now),
    now,
  );
  assert.equal(report.balance[0].loweredPriority, 2);
  // In the same statement as the other totals (the outcomes of the month, with the test filter), by the order of the
  // four priorities; an outcome without priorities (before 0024) is not counted (array_position of NULL is NULL).
  const totals = team.calls.filter(isTotals);
  assert.equal(totals.length, 1);
  const sql = totals[0].sql.replace(/\s+/g, ' ');
  assert.match(
    sql,
    /count\(\*\) FILTER \(WHERE array_position\(ARRAY\['low','normal','high','urgent'\],o\."initialPriority"\) > array_position\(ARRAY\['low','normal','high','urgent'\],o\."finalPriority"\)\)::int AS lowered/,
  );
  assert.match(sql, /COALESCE\(o\.lowered,0\)::int AS "loweredPriority"/);
  // A month without outcomes: zero, not null.
  const empty = fakeTx(call => (isAgentRows(call) ? perMonth(call, []) : []));
  const quiet = await getMonthlyMetrics(
    empty.tx,
    access('owner'),
    parseMonthlyMetricsQuery(params('from=2026-10&months=1'), now),
    now,
  );
  assert.equal(quiet.balance[0].loweredPriority, 0);
  // One person (an agent, or a person an admin picks): a team figure, so null, and the totals are not read.
  for (const [actor, query] of [
    [access('agent', 'agent-1'), 'from=2026-10&months=1'],
    [access('admin', 'admin-1'), 'from=2026-10&months=1&memberId=agent-2'],
  ] as const) {
    const person = fakeTx(selfAnswer);
    const own = await getMonthlyMetrics(person.tx, actor, parseMonthlyMetricsQuery(params(query), now), now);
    assert.equal(own.balance[0].loweredPriority, null);
    assert.equal(person.calls.filter(isTotals).length, 0);
  }
});
