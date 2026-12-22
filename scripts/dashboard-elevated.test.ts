// Dashboard, parte 1: «Prioridad alta» con la prioridad ACTUAL del ticket (high o urgent), los conteos del Resumen
// con el mismo alcance que la lista (scopeFor) y el feed del cliente sin nada nuevo. Sin base: se captura el SQL que
// cada lectura envía y los valores que enlaza.
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { Database, type PreparedStatement } from '../db/database';
import type { AccessContext } from '../lib/access';
import { getTicketFeed } from '../lib/ticket-feed';
import { emptyTicketCounts, getElevatedTickets, getTicketCounts, getTicketPage } from '../lib/ticket-search';
import {
  ELEVATED_PRIORITIES,
  isTicketPriorityFilter,
  parseTicketSearch,
  SearchQueryError,
} from '../lib/ticket-search-query';
import { normalizeTeamFilters } from '../hooks/use-team-filters';
import { savedViewFiltersSchema } from '../lib/work-organization-model';

const actor = (role: AccessContext['role'], extra: Partial<AccessContext['member']> = {}): AccessContext => ({
  organizationId: 'org-a',
  ownerId: 'owner-a',
  userId: `user-${role}`,
  role,
  member: {
    id: `member-${role}`,
    name: role,
    email: `${role}@example.test`,
    role,
    status: 'active',
    customerCompanyId: null,
    companyAccess: 'own',
    ...extra,
  } as AccessContext['member'],
});
const staff = actor('agent');
const client = actor('client', { customerCompanyId: 'company-1' });

type Captured = { sql: string; values: readonly unknown[] };
async function capture<T>(work: () => Promise<T>, rows: (sql: string) => unknown[] = () => []) {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none';
  const calls: Captured[] = [];
  const execute = mock.method(Database.prototype, 'execute', async (statement: PreparedStatement) => {
    calls.push({ sql: statement.sql, values: statement.values });
    return { results: rows(statement.sql), meta: { changes: 0 } };
  });
  try {
    return { result: await work(), calls };
  } finally {
    execute.mock.restore();
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
}
const squash = (sql: string) => sql.replace(/\s+/g, ' ');

test('la consulta acepta priority=elevated y sigue rechazando lo demás', () => {
  assert.deepEqual([...ELEVATED_PRIORITIES], ['high', 'urgent']);
  assert.equal(parseTicketSearch(new URLSearchParams({ priority: 'elevated' })).priority, 'elevated');
  for (const priority of ['all', 'urgent', 'high', 'normal', 'low'])
    assert.equal(parseTicketSearch(new URLSearchParams({ priority })).priority, priority);
  for (const priority of ['', 'ELEVATED', 'elevated ', "elevated' OR 1=1 --", 'high,urgent', 'alta'])
    assert.throws(() => parseTicketSearch(new URLSearchParams({ priority })), SearchQueryError, priority);
  assert.ok(isTicketPriorityFilter('elevated'));
  assert.ok(!isTicketPriorityFilter('critical'));
  // The inbox keeps it after a reload, and a saved view can hold it.
  assert.equal(normalizeTeamFilters({ priority: 'elevated' }).priority, 'elevated');
  assert.equal(normalizeTeamFilters({ priority: 'critical' }).priority, 'all');
  assert.equal(savedViewFiltersSchema.parse({ priority: 'elevated' }).priority, 'elevated');
  assert.throws(() => savedViewFiltersSchema.parse({ priority: 'critical' }));
});

test('el filtro elevated de getTicketPage es high o urgent, acotado y sin enlazar «elevated»', async () => {
  const { calls } = await capture(() =>
    getTicketPage(staff, parseTicketSearch(new URLSearchParams({ queue: 'open', priority: 'elevated' }))),
  );
  assert.equal(calls.length, 2, 'la página y su total');
  for (const call of calls) {
    const sql = squash(call.sql);
    assert.match(sql, /t\.priority IN \('high','urgent'\)/);
    assert.match(sql, /t\."ownerId" = \$1/, 'el alcance de scopeFor');
    assert.match(sql, /live\.status='active'/, 'la membresía vigente de ticketReadScope');
    assert.match(sql, /t\.status NOT IN \('resolved','closed'\)/, 'la cola de activos');
    assert.ok(!call.values.includes('elevated'));
  }
  // A single priority still binds its value.
  const high = parseTicketSearch(new URLSearchParams({ priority: 'high' }));
  const single = await capture(() => getTicketPage(staff, high));
  assert.match(single.calls[0].sql, /t\.priority=\$\d+/);
  assert.ok(single.calls[0].values.includes('high'));
});

test('getTicketCounts cuenta elevated (activos high/urgent) y los «míos» en la misma consulta', async () => {
  const { calls, result } = await capture(() => getTicketCounts(staff, '2026-12-22T12:00:00.000Z'));
  assert.equal(calls.length, 1);
  const sql = squash(calls[0].sql);
  assert.match(sql, /FROM tickets t WHERE \(t\."ownerId" = \$1\) AND EXISTS/);
  const filter = (name: string) =>
    new RegExp(`count\\(\\*\\) FILTER \\(WHERE ((?:[^()]|\\([^()]*\\))*)\\)::int AS "?${name}"?[,\\s]`);
  const clause = (name: string) => filter(name).exec(`${sql} `)?.[1] ?? assert.fail(`falta ${name}`);
  const active = "t.status NOT IN ('resolved','closed')";
  assert.equal(clause('elevated'), `${active} AND t.priority IN ('high','urgent')`);
  // The live-membership check of ticketReadScope binds the member first; «mine» is the last binding of it.
  const member = calls[0].values.lastIndexOf(staff.member.id) + 1;
  assert.ok(member > calls[0].values.indexOf(staff.member.id) + 1);
  assert.ok(member > 0);
  const mine = `t."assigneeMemberId"=$${member}`;
  assert.equal(clause('mineInProgress'), `${active} AND ${mine}`);
  assert.equal(clause('mineResolved'), `t.status='resolved' AND ${mine}`);
  const overdue = `${active.replace(/[().]/g, '\\$&')} AND t\\."dueAt"<\\$\\d+ AND t\\."assigneeMemberId"=\\$${member}`;
  assert.match(clause('mineOverdue'), new RegExp(`^${overdue}$`));
  assert.equal(clause('mineElevated'), `${active} AND t.priority IN ('high','urgent') AND ${mine}`);
  // Without a row every counter is 0, the new ones too.
  assert.deepEqual(result, emptyTicketCounts());
  assert.deepEqual(emptyTicketCounts(), {
    all: 0,
    active: 0,
    unassigned: 0,
    inProgress: 0,
    resolved: 0,
    closed: 0,
    mine: 0,
    overdue: 0,
    elevated: 0,
    mineInProgress: 0,
    mineResolved: 0,
    mineOverdue: 0,
    mineElevated: 0,
  });
});

test('un cliente recibe conteos solo de su alcance (el mismo scopeFor), no un elevated global', async () => {
  const { calls } = await capture(() => getTicketCounts(client));
  const sql = squash(calls[0].sql);
  // canAccessTicket for a client: their own requests or, as manager, their company's. Never the whole workspace.
  assert.match(sql, /t\."requesterMemberId" = \$2/);
  assert.match(sql, /\$4::boolean AND \$3::text IS NOT NULL AND t\."customerCompanyId" = \$3::text/);
  assert.deepEqual(calls[0].values.slice(0, 4), ['owner-a', client.member.id, 'company-1', false]);
});

test('«Prioridad alta»: hasta 5 activos high/urgent por plazo, acotados y solo para el equipo', async () => {
  const all = await capture(() => getElevatedTickets(staff));
  assert.equal(all.calls.length, 1);
  const sql = squash(all.calls[0].sql);
  assert.match(sql, /FROM tickets t WHERE \(t\."ownerId" = \$1\) AND EXISTS/);
  assert.match(sql, /AND t\.status NOT IN \('resolved','closed'\) AND t\.priority IN \('high','urgent'\)/);
  assert.match(sql, /ORDER BY t\."dueAt" ASC NULLS LAST,t\.id ASC LIMIT \$\d+$/);
  assert.equal(all.calls[0].values.at(-1), 5);
  assert.doesNotMatch(sql, /assigneeMemberId"=/);
  const mine = await capture(() => getElevatedTickets(staff, { mine: true }));
  const mineSql = squash(mine.calls[0].sql);
  const member = mine.calls[0].values.lastIndexOf(staff.member.id) + 1;
  assert.match(mineSql, new RegExp(`AND t\\."assigneeMemberId"=\\$${member} ORDER BY`));
  // A client never reaches this read (the Resumen is for the team) and nothing is queried.
  const statusOf = (error: { status?: number }) => error.status;
  const refused = await capture(() => getElevatedTickets(client).then(() => 'leído', statusOf));
  assert.equal(refused.result, 403);
  assert.equal(refused.calls.length, 0);
});

test('el feed del equipo trae «Prioridad alta»; el del cliente queda igual que antes y no lo consulta', async () => {
  // What the rest of the feed needs from the database: the counts row, the alert settings and the alerts page.
  const rows = (sql: string): unknown[] => {
    if (/count\(\*\)::int AS "all"/.test(sql)) return [emptyTicketCounts()];
    if (/FROM "notificationSettings"/.test(sql))
      return [{ ownerId: 'owner-a', alertsActivatedAt: '2026-01-01T00:00:00.000Z', remindersEnabled: false }];
    if (/AS "unreadCount"/.test(sql)) return [{ items: [], unreadCount: 0, snapshotAt: '2026-12-22T12:00:00.000Z' }];
    return [];
  };
  const team = await capture(() => getTicketFeed(staff), rows);
  assert.deepEqual(team.result.elevatedTickets, { all: [], mine: [] });
  const lists = team.calls.filter(call => /ORDER BY t\."dueAt" ASC/.test(call.sql)).map(call => squash(call.sql));
  assert.equal(lists.length, 2, 'todo el espacio y míos');
  assert.equal(lists.filter(sql => /t\."assigneeMemberId"=\$\d+ ORDER BY/.test(sql)).length, 1);
  const portal = await capture(() => getTicketFeed(client), rows);
  assert.deepEqual(Object.keys(portal.result).sort(), [
    'alerts',
    'alertsPage',
    'messages',
    'ticketCounts',
    'ticketDepartments',
    'ticketPage',
    'tickets',
  ]);
  assert.equal(portal.calls.filter(call => /ORDER BY t\."dueAt" ASC/.test(call.sql)).length, 0);
});
