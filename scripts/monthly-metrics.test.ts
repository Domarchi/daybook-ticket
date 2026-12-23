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
import { getAgentMetrics } from '../lib/agent-metrics';
import { MetricsQueryError, parseMetricsQuery, type AgentMetric } from '../lib/agent-metrics-model';
import { getMonthlyMetrics } from '../lib/monthly-metrics';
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
  const { tx } = fakeTx(call => (isAgentRows(call) ? [row('agent-1')] : []));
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
    if (isAgentRows(call)) return rows;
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
  assert.equal(calls.filter(isAgentRows).length, 3, 'una lectura por mes, la de getAgentMetrics');
});

test('un cliente o un perfil desconocido recibe 403 antes de cualquier consulta', async () => {
  for (const role of ['client', 'operator', 'agent']) {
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
  const lib = read('lib/monthly-metrics.ts');
  assert.match(lib, /await acquireTicketWorkLock\(tx, access\.ownerId\);/);
  assert.match(lib, /await lockAccess\(tx, access\)/);
  const dispatched = WORKSPACE_ROUTE_REGISTRY.find(item => item.pattern.test('metrics/monthly'));
  assert.equal(typeof (dispatched?.handlers as { GET?: unknown } | undefined)?.GET, 'function');
  assert.deepEqual(TENANT_ISOLATION_MANIFEST['metrics/monthly'], { class: 'workspace', cases: ['monthly-metrics'] });
});
