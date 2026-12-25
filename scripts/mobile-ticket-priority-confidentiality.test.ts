/**
 * F2 — confidencialidad de la prioridad derivada (revisión Fable, «Endurecer F2»). Recorre las claves de lo que
 * responden el alta y el PATCH a un cliente, y el detalle y la lista a un agente:
 * - requesterTier (la categoría del solicitante al crear) solo llega a owner y admin;
 * - prioritySource nunca llega a un cliente;
 * - requesterJobTitle y requesterAreaName no llegan a un cliente; al personal sí.
 * Sin base de datos: un Postgres simulado devuelve de una fila completa SOLO las columnas que pide cada SELECT, así una
 * lectura que pidiera de más (SELECT *, t.*) se ve aquí. Se llama mobile-*.test.ts porque importa los esquemas de la app.
 */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import type { PoolClient } from 'pg';
import { Database, type PreparedStatement } from '../db/database';
import { requireStaff, type AccessContext } from '../lib/access';
import { ApiError } from '../lib/server';
import { getConversationPage, getElevatedTickets, getTicketPage } from '../lib/ticket-search';
import { parseTicketSearch } from '../lib/ticket-search-query';
import {
  operationHash,
  patchTicketInTransaction,
  presentTicketResult,
  runOperation,
  storedTicketResult,
} from '../lib/ticket-mutations';
import { conversationSchema, ticketPageSchema, ticketSchema } from '../mobile/src/data/schemas';

const SECRET_KEYS = ['requesterTier', 'prioritySource', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'];

function hasKeyDeep(value: unknown, key: string): boolean {
  const walk = (node: unknown): boolean =>
    Array.isArray(node)
      ? node.some(walk)
      : node !== null &&
        typeof node === 'object' &&
        Object.entries(node).some(([name, item]) => name === key || walk(item));
  return walk(JSON.parse(JSON.stringify(value ?? null)));
}

/** A ticket as PostgreSQL stores it after 0024: every column, the internal ones included. */
const STORED = Object.freeze({
  isTest: false,
  id: 7,
  ownerId: 'owner-a',
  creationKey: '00000000-0000-4000-8000-000000000007',
  subject: 'Impresora del directorio',
  requesterName: 'Rosa',
  requesterEmail: 'rosa@example.test',
  requesterMemberId: 'member-client',
  customerCompanyId: null,
  version: 3,
  department: 'Soporte',
  assignee: '',
  assigneeMemberId: null,
  status: 'open',
  priority: 'high',
  createdAt: '2026-12-21T12:00:00.000Z',
  updatedAt: '2026-12-21T12:00:00.000Z',
  dueAt: '2026-12-21T20:00:00.000Z',
  slaPolicySnapshot: null,
  slaStartedAt: '2026-12-21T12:00:00.000Z',
  faultGroup: null,
  faultElement: null,
  requirement: null,
  categorySource: 'bot',
  categoryConfidence: 'low',
  prioritySource: 'tier',
  requesterTier: 'high',
  requesterJobTitle: 'Jefa de finanzas',
  requesterAreaId: 'area-1',
  requesterAreaName: 'Finanzas',
});

function actor(role: AccessContext['role']): AccessContext {
  return {
    organizationId: 'daybook',
    ownerId: 'owner-a',
    userId: `user-${role}`,
    role,
    member: {
      id: `member-${role}`,
      name: role,
      email: `${role}@example.test`,
      role,
      status: 'active',
      hasAccount: true,
      customerCompanyId: null,
      companyAccess: 'own',
      createdAt: STORED.createdAt,
      updatedAt: STORED.createdAt,
    },
  };
}
const memberRow = (role: AccessContext['role']) => ({
  ...actor(role).member,
  ownerId: 'owner-a',
  organizationId: 'daybook',
  userId: `user-${role}`,
  userTier: 'high',
  jobTitle: 'Jefa de finanzas',
  areaId: 'area-1',
});

/** The columns a `SELECT <list> FROM tickets t` asks for, as PostgreSQL would return them. */
function selectedColumns(sql: string): Record<string, unknown> {
  const list = /SELECT\s+([\s\S]*?)\s+FROM tickets t\b/.exec(sql)?.[1];
  assert.ok(list, `not a ticket read: ${sql.slice(0, 80)}`);
  assert.doesNotMatch(list, /\*/, 'a ticket answer never reads every column');
  return Object.fromEntries(
    list.split(',').map(column => {
      const key = column.trim().replace(/^t\./, '').replace(/"/g, '');
      assert.ok(key in STORED, `unknown column ${key}`);
      return [key, STORED[key as keyof typeof STORED]];
    }),
  );
}

/** Runs `work` with db() answering ticket reads from STORED (only the selected columns) and nothing else. */
async function withDatabase<T>(work: () => Promise<T>) {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none';
  const execute = mock.method(Database.prototype, 'execute', async (statement: PreparedStatement) => {
    if (/count\(\*\)/.test(statement.sql)) return { results: [{ total: 1 }], meta: { changes: 0 } };
    if (
      /FROM tickets t\b/.test(statement.sql) &&
      /^\s*SELECT\s+(?!count)/.test(statement.sql) &&
      !/FROM messages/.test(statement.sql)
    )
      return { results: [selectedColumns(statement.sql)], meta: { changes: 0 } };
    return { results: [], meta: { changes: 0 } };
  });
  try {
    return await work();
  } finally {
    execute.mock.restore();
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
}

/** A transaction that answers by statement; it records every call. */
function fakeTx(answer: (sql: string, values: unknown[]) => unknown[] | undefined) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const tx = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values });
      const rows = answer(sql, values) ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  return { tx: tx as unknown as PoolClient, calls };
}

test('the list, the detail and «Prioridad alta» as an agent: source and snapshot, never the category', async () => {
  const agent = actor('agent');
  const page = await withDatabase(() => getTicketPage(agent, parseTicketSearch(new URLSearchParams())));
  const detail = await withDatabase(() => getConversationPage(agent, 7));
  const elevated = await withDatabase(() => getElevatedTickets(agent));
  for (const [name, answer] of [
    ['list', page],
    ['detail', detail],
    ['elevated', elevated],
  ] as const) {
    assert.equal(hasKeyDeep(answer, 'requesterTier'), false, `${name}: an agent never receives the category`);
    // Positive control: the team does receive the source and the snapshot (the read is not just empty).
    assert.equal(hasKeyDeep(answer, 'prioritySource'), true, `${name}: source`);
    assert.equal(hasKeyDeep(answer, 'requesterAreaName'), true, `${name}: area`);
    assert.equal(hasKeyDeep(answer, 'requesterJobTitle'), true, `${name}: job title`);
    for (const key of ['ownerId', 'creationKey', 'slaPolicySnapshot']) assert.equal(hasKeyDeep(answer, key), false);
  }
  assert.equal(detail.ticket.prioritySource, 'tier');
  // The mobile app (an APK already installed) parses those answers and drops what it does not know.
  const parsedPage = ticketPageSchema.safeParse(page);
  assert.ok(parsedPage.success, parsedPage.error?.message);
  const parsedDetail = conversationSchema.safeParse(detail);
  assert.ok(parsedDetail.success, parsedDetail.error?.message);
  for (const key of SECRET_KEYS)
    assert.equal(hasKeyDeep(parsedDetail.data?.ticket, key), false, `the app keeps no ${key}`);
  assert.ok(ticketSchema.safeParse(detail.ticket).success);
});

test('the list and the detail as owner or admin carry the category; as a client, none of the F2 columns', async () => {
  for (const role of ['owner', 'admin'] as const) {
    const page = await withDatabase(() => getTicketPage(actor(role), parseTicketSearch(new URLSearchParams())));
    const detail = await withDatabase(() => getConversationPage(actor(role), 7));
    assert.equal(page.items[0].requesterTier, 'high', role);
    assert.equal(detail.ticket.requesterTier, 'high', role);
  }
  const client = actor('client');
  const page = await withDatabase(() => getTicketPage(client, parseTicketSearch(new URLSearchParams())));
  const detail = await withDatabase(() => getConversationPage(client, 7));
  for (const key of SECRET_KEYS) {
    assert.equal(hasKeyDeep(page, key), false, `client list: ${key}`);
    assert.equal(hasKeyDeep(detail, key), false, `client detail: ${key}`);
  }
  // Positive control: the client still sees the priority of their ticket, as today.
  assert.equal(detail.ticket.priority, 'high');
});

/**
 * runOperation for a new ticket as app/api/tickets/route.ts calls it (presentTicketResult, storedTicketResult), over a
 * fake transaction: `stored` is what operations."resultJson" holds, `live` the ticket row a replay locks (SELECT *).
 */
function ticketOperation(
  role: AccessContext['role'],
  options: { stored?: string; live?: Record<string, unknown> } = {},
) {
  const who = actor(role);
  const payload = { operationId: `op-${role}`, subject: STORED.subject };
  const state = { stored: options.stored ?? 'null', writes: 0 };
  const run = async (work: () => Promise<{ ticket: Record<string, unknown> }>) => {
    const transaction = mock.method(Database.prototype, 'transaction', async (inner: (tx: PoolClient) => unknown) => {
      const { tx } = fakeTx((sql, values) => {
        if (/FROM members WHERE id=\$1/.test(sql)) return [{ ...memberRow(role), id: values[0] }];
        if (/SELECT \* FROM operations/.test(sql))
          return [
            {
              ownerId: 'owner-a',
              memberId: who.member.id,
              kind: 'ticket',
              requestHash: operationHash(payload),
              resultJson: state.stored,
            },
          ];
        if (/^UPDATE operations/.test(sql)) {
          state.writes += 1;
          state.stored = String(values[0]);
        }
        if (/SELECT \* FROM tickets WHERE id=\$1/.test(sql)) return [{ ...(options.live ?? STORED) }];
        return [];
      });
      return inner(tx);
    });
    const saved = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none';
    try {
      return await runOperation(
        who,
        payload.operationId,
        'ticket',
        payload,
        work,
        presentTicketResult,
        storedTicketResult,
      );
    } finally {
      transaction.mock.restore();
      if (saved === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = saved;
    }
  };
  return { run, state };
}
const FIRST_WRITE = async () => ({ ticket: { ...STORED } });
const NO_SECOND_WRITE = async (): Promise<{ ticket: Record<string, unknown> }> => assert.fail('no second write');

test('the answer to a new ticket created by a client never carries the source nor the snapshot (first time and replay)', async () => {
  const operation = ticketOperation('client');
  // The work returns the inserted row (RETURNING *), as in app/api/tickets/route.ts.
  const first = await operation.run(FIRST_WRITE);
  const replay = await operation.run(NO_SECOND_WRITE);
  for (const answer of [first, replay]) {
    for (const key of SECRET_KEYS) assert.equal(hasKeyDeep(answer, key), false, key);
    for (const key of ['ownerId', 'creationKey', 'slaPolicySnapshot', 'slaStartedAt'])
      assert.equal(hasKeyDeep(answer, key), false, key);
    assert.equal(answer.ticket.priority, 'high', 'the client sees the priority, without where it came from');
  }
  assert.equal(operation.state.writes, 1);
});

test('I-2: operations keeps the projected row, never the requester snapshot nor the internal columns', async () => {
  for (const role of ['owner', 'admin', 'agent', 'client'] as const) {
    const operation = ticketOperation(role);
    await operation.run(FIRST_WRITE);
    const stored = JSON.parse(operation.state.stored);
    for (const key of [
      'requesterTier',
      'requesterJobTitle',
      'requesterAreaId',
      'requesterAreaName',
      'ownerId',
      'creationKey',
      'slaPolicySnapshot',
    ])
      assert.equal(hasKeyDeep(stored, key), false, `${role}: operations keeps ${key}`);
    for (const value of [STORED.requesterJobTitle, STORED.requesterAreaName, STORED.requesterAreaId])
      assert.ok(!operation.state.stored.includes(value), `${role}: operations keeps ${value}`);
    // What a replay needs that no requester snapshot is: the id (to lock the ticket again), the base columns, the
    // source and the SLA start of the team's answer.
    assert.deepEqual(Object.keys(stored), ['ticket']);
    assert.equal(stored.ticket.id, STORED.id);
    assert.equal(stored.ticket.prioritySource, 'tier');
    assert.equal(stored.ticket.slaStartedAt, STORED.slaStartedAt);
    assert.equal(stored.ticket.priority, 'high');
  }
});

test('I-2: a replay answers each role exactly what its first answer was', async () => {
  for (const role of ['owner', 'admin', 'agent', 'client'] as const) {
    const operation = ticketOperation(role);
    const first = await operation.run(FIRST_WRITE);
    const replay = await operation.run(NO_SECOND_WRITE);
    assert.deepEqual(replay, first, role);
    assert.deepEqual(first, presentTicketResult({ ticket: { ...STORED } }, actor(role)), role);
    assert.equal(operation.state.writes, 1, role);
  }
  // Positive control: owner and admin do get the category on the replay, from the locked ticket row.
  const admin = ticketOperation('admin');
  await admin.run(FIRST_WRITE);
  assert.equal((await admin.run(NO_SECOND_WRITE)).ticket.requesterTier, 'high');
});

test('I-2: after an erasure, a replay of an operation stored before this change answers the erased ticket, not the old copy', async () => {
  // The old format: the full row (RETURNING *) with the job title and the category.
  const old = JSON.stringify({ ticket: { ...STORED } });
  const erased = {
    ...STORED,
    requesterName: 'Persona eliminada',
    requesterTier: null,
    requesterJobTitle: null,
    requesterAreaId: null,
    requesterAreaName: null,
  };
  for (const role of ['owner', 'admin', 'agent'] as const) {
    const replay = await ticketOperation(role, { stored: old, live: erased }).run(NO_SECOND_WRITE);
    for (const key of ['requesterJobTitle', 'requesterAreaId', 'requesterAreaName'])
      assert.equal((replay.ticket as Record<string, unknown>)[key], null, `${role}: ${key}`);
    if (role !== 'agent') assert.equal(replay.ticket.requesterTier, null, `${role}: requesterTier`);
    assert.ok(!JSON.stringify(replay).includes(STORED.requesterJobTitle), role);
    // The priority and its source stay (the decision keeps them).
    assert.equal(replay.ticket.priority, 'high');
    assert.equal(replay.ticket.prioritySource, 'tier');
  }
});

test('a replay answers with the role re-read now: an admin demoted to agent no longer gets the category', () => {
  const stored = { ticket: { ...STORED } };
  assert.equal(presentTicketResult(stored, actor('admin')).ticket.requesterTier, 'high');
  const agent = presentTicketResult(stored, actor('agent')).ticket;
  assert.equal('requesterTier' in agent, false);
  assert.equal(agent.prioritySource, 'tier');
  const client = presentTicketResult(stored, actor('client')).ticket;
  for (const key of SECRET_KEYS) assert.equal(key in client, false, key);
});

test('a client PATCHing the priority gets 403 and nothing is read or written about the ticket', async () => {
  assert.throws(
    () => requireStaff(actor('client')),
    (error: unknown) => error instanceof ApiError && error.status === 403,
  );
  const { tx, calls } = fakeTx(sql => (/FROM members WHERE id=\$1/.test(sql) ? [memberRow('client')] : []));
  await assert.rejects(
    patchTicketInTransaction(tx, actor('client'), 7, { priority: 'urgent' }),
    (error: unknown) => error instanceof ApiError && error.status === 403 && !hasKeyDeep(error, 'ticket'),
  );
  assert.ok(!calls.some(call => /tickets/.test(call.sql)), 'no ticket read nor write');
});

test('an agent lowering the priority: manual source, recomputed deadline, event with the actor, answer without category', async () => {
  const updates: { sql: string; values: unknown[] }[] = [];
  const { tx, calls } = fakeTx((sql, values) => {
    if (/FROM members WHERE id=\$1/.test(sql)) return [memberRow('agent')];
    if (/SELECT \* FROM tickets WHERE id=\$1/.test(sql)) return [{ ...STORED }];
    if (/^UPDATE tickets SET/.test(sql)) {
      updates.push({ sql, values });
      const keys = [...sql.matchAll(/"(\w+)"=\$(\d+)/g)].filter(([, key]) => key !== 'ownerId');
      return [{ ...STORED, ...Object.fromEntries(keys.map(([, key, n]) => [key, values[Number(n) - 1]])) }];
    }
    return [];
  });
  const result = await patchTicketInTransaction(tx, actor('agent'), 7, { priority: 'normal' });
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /"priority"=\$1,"prioritySource"=\$2,"dueAt"=\$3/);
  assert.deepEqual(updates[0].values.slice(0, 2), ['normal', 'manual']);
  // Without a stored policy snapshot, from creation with the workspace hours (24 h for normal by default).
  assert.equal(updates[0].values[2], '2026-12-22T12:00:00.000Z');
  const event = calls.find(call => /INSERT INTO "ticketEvents"/.test(call.sql) && call.values[5] === 'priority');
  assert.ok(event, 'a priority event');
  assert.deepEqual(event.values.slice(3, 8), ['member-agent', 'agent', 'priority', 'high', 'normal']);
  assert.equal(hasKeyDeep(result, 'requesterTier'), false);
  assert.equal(result.ticket.prioritySource, 'manual');
  assert.equal(result.ticket.priority, 'normal');
  for (const key of ['ownerId', 'creationKey', 'slaPolicySnapshot']) assert.equal(hasKeyDeep(result, key), false, key);
});

test('resolving after a lowering freezes initialPriority (from the first priority event) and finalPriority', async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none';
  const execute = mock.method(Database.prototype, 'execute', async () => ({ results: [], meta: { changes: 0 } }));
  const lowered = { ...STORED, priority: 'normal', prioritySource: 'manual' };
  const { tx, calls } = fakeTx((sql, values) => {
    if (/FROM members WHERE id=\$1/.test(sql)) return [memberRow('agent')];
    if (/SELECT \* FROM tickets WHERE id=\$1/.test(sql)) return [{ ...lowered }];
    if (/FROM "ticketEvents" WHERE "ownerId"=\$1 AND "ticketId"=\$2 AND action='priority'/.test(sql)) {
      assert.deepEqual(values, ['owner-a', 7]);
      return [{ beforeValue: 'high' }];
    }
    if (/INSERT INTO "ticketSlaOutcomes"/.test(sql)) return [{ id: 'outcome-1' }];
    if (/^UPDATE tickets SET/.test(sql)) return [{ ...lowered, status: 'resolved', version: 4 }];
    return [];
  });
  try {
    await patchTicketInTransaction(tx, actor('agent'), 7, { status: 'resolved' });
  } finally {
    execute.mock.restore();
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
  const outcome = calls.find(call => /INSERT INTO "ticketSlaOutcomes"/.test(call.sql));
  assert.ok(outcome);
  assert.match(outcome.sql, /"initialPriority","finalPriority"\)/);
  assert.deepEqual(outcome.values.slice(9), ['high', 'normal']);
});
