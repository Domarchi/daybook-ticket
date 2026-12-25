/**
 * F2 r4 (I-2b, revisión Strange r2): operations."resultJson" nunca guarda la instantánea de una persona. La tabla no se
 * purga y entra en los respaldos, así que lo que se escribe ahí sobrevive al borrado si el borrado no lo limpia.
 * - Cada llamado a runOperation en app/ y lib/ declara su `store`, y cada `store` deja fuera, en cualquier nivel, las
 *   claves de la instantánea del solicitante (requester*) y los atributos del miembro (userTier, jobTitle).
 * - runOperation quita esas claves de lo que guarda aunque un `store` las deje pasar (red final).
 * - La encuesta guarda solo { ticket: { id }, satisfaction } y su repetición sigue comprobando el ACL del ticket actual.
 * - El borrado limpia las filas viejas de la encuesta de esa persona por ownerId y memberId (índice operations_scope).
 * - Los demás escritores de operations están en una lista cerrada: uno nuevo obliga a revisarlo aquí.
 * Sin base de datos: un Postgres simulado responde solo lo que cada prueba necesita.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { mock } from 'node:test';
import type { PoolClient } from 'pg';
import { Database } from '../db/database';
import type { AccessContext } from '../lib/access';
import { eraseMemberInTransaction } from '../lib/member-erasure';
import { ApiError } from '../lib/server';
import {
  operationHash,
  PERSONAL_SNAPSHOT_KEYS,
  presentTicketResult,
  runOperation,
  storedMessageResult,
  storedSatisfactionResult,
  storedTicketResult,
} from '../lib/ticket-mutations';

const FORBIDDEN = [
  'requesterTier',
  'requesterJobTitle',
  'requesterAreaId',
  'requesterAreaName',
  'userTier',
  'jobTitle',
  'areaId',
] as const;

/** Every key of a JSON value, at any depth. */
function keysDeep(value: unknown): Set<string> {
  const found = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node !== null && typeof node === 'object')
      for (const [key, item] of Object.entries(node)) {
        found.add(key);
        walk(item);
      }
  };
  walk(JSON.parse(JSON.stringify(value ?? null)));
  return found;
}
const leaked = (value: unknown) => FORBIDDEN.filter(key => keysDeep(value).has(key));

/** A ticket row as SELECT * returns it after 0024, with the requester snapshot. */
const TICKET_ROW = Object.freeze({
  id: 7,
  ownerId: 'owner-a',
  creationKey: 'creation-7',
  subject: 'Impresora',
  status: 'resolved',
  priority: 'high',
  prioritySource: 'tier',
  requesterMemberId: 'member-client',
  requesterName: 'Rosa',
  requesterEmail: 'rosa@example.test',
  customerCompanyId: null,
  requesterTier: 'high',
  requesterJobTitle: 'Jefa de finanzas',
  requesterAreaId: 'area-1',
  requesterAreaName: 'Finanzas',
  slaPolicySnapshot: '{}',
  slaStartedAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
});
/** A member row (SELECT * FROM members) with its F1 attributes. */
const MEMBER_ROW = Object.freeze({
  id: 'member-client',
  name: 'Rosa',
  email: 'rosa@example.test',
  role: 'client',
  userTier: 'high',
  jobTitle: 'Jefa de finanzas',
  areaId: 'area-1',
});
const SATISFACTION = Object.freeze({
  id: 'sat-1',
  ticketId: 7,
  resolvedAt: '2026-12-02T10:00:00.000Z',
  score: 5,
  comment: 'Gracias',
  submittedAt: '2026-12-03T10:00:00.000Z',
  available: false,
});

test('I-2b: the survey keeps only the ticket id and the survey answer', () => {
  const stored = storedSatisfactionResult({ ticket: { ...TICKET_ROW }, satisfaction: { ...SATISFACTION } });
  assert.deepEqual(stored, { ticket: { id: 7 }, satisfaction: SATISFACTION });
});

test('every store produces an object without the snapshot keys at any level, even from a poisoned result', () => {
  const poisoned = {
    ticket: { ...TICKET_ROW, requester: { ...MEMBER_ROW } },
    satisfaction: { ...SATISFACTION, member: { ...MEMBER_ROW } },
    message: {
      id: 1,
      ticketId: 7,
      author: 'Rosa',
      body: 'Hola',
      kind: 'reply',
      mentions: [{ ...MEMBER_ROW }],
      quote: { id: 2, author: 'Rosa', ticket: { ...TICKET_ROW } },
    },
  };
  // Positive control: the fixture carries all of them.
  assert.deepEqual(leaked(poisoned), [...FORBIDDEN]);
  for (const [name, store] of Object.entries(STORES)) {
    const stored = store(structuredClone(poisoned) as never);
    assert.deepEqual(leaked(stored), [], `${name} keeps a snapshot key`);
  }
  // What each one keeps of the real result.
  assert.equal(storedTicketResult({ ticket: { ...TICKET_ROW } }).ticket.id, 7);
  assert.equal(storedMessageResult({ message: { id: 1, ticketId: 7, kind: 'reply' } }).message.ticketId, 7);
  assert.deepEqual(PERSONAL_SNAPSHOT_KEYS, [...FORBIDDEN]);
});

/** The `store` each route declares, by file. A new runOperation call must be added here with its store. */
const STORES = {
  storedTicketResult,
  storedMessageResult,
  storedSatisfactionResult,
} as const;
const ROUTE_STORES: Record<string, keyof typeof STORES> = {
  'app/api/tickets/route.ts': 'storedTicketResult',
  'app/api/tickets/[id]/messages/route.ts': 'storedMessageResult',
  'app/api/tickets/[id]/satisfaction/route.ts': 'storedSatisfactionResult',
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? entry.name === 'node_modules' || entry.name.startsWith('.')
        ? []
        : sourceFiles(join(directory, entry.name))
      : /\.(ts|tsx|mjs)$/.test(entry.name)
        ? [join(directory, entry.name)]
        : [],
  );
}
/**
 * The argument list of each call `name(` in a source: from the parenthesis to its match, skipping strings, template
 * literals and comments (their parentheses do not count).
 */
function callArguments(source: string, name: string): string[] {
  const calls: string[] = [];
  const pattern = new RegExp(`(?<![\\w.])${name}\\(`, 'g');
  for (const match of source.matchAll(pattern)) {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 1,
      index = start;
    while (index < source.length && depth > 0) {
      const char = source[index];
      if (char === '/' && source[index + 1] === '/') index = source.indexOf('\n', index);
      else if (char === '/' && source[index + 1] === '*') index = source.indexOf('*/', index) + 1;
      else if (char === "'" || char === '"' || char === '`') {
        index++;
        while (index < source.length && source[index] !== char) index += source[index] === '\\' ? 2 : 1;
      } else if (char === '(') depth++;
      else if (char === ')') depth--;
      index++;
    }
    calls.push(source.slice(start, index - 1));
  }
  return calls;
}

test('every runOperation call in app/ and lib/ declares its store, and it is the reviewed one', () => {
  const found: Record<string, string[]> = {};
  for (const file of ['app', 'lib'].flatMap(sourceFiles)) {
    const source = readFileSync(file, 'utf8');
    const calls = callArguments(source, 'runOperation').filter(
      // The definition itself (export async function runOperation<T, R = T>(...)) is not a call.
      args => !args.startsWith('\n  access: AccessContext'),
    );
    if (calls.length) found[file] = calls;
  }
  assert.deepEqual(Object.keys(found).sort(), Object.keys(ROUTE_STORES).sort(), 'the files that call runOperation');
  for (const [file, calls] of Object.entries(found)) {
    assert.equal(calls.length, 1, `${file}: one call`);
    const last = calls[0]
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\s+/g, ' ')
      .replace(/,\s*$/, '')
      .trim();
    // The store is the last argument (positional: work, present, store).
    assert.ok(
      last.endsWith(`, ${ROUTE_STORES[file]}`),
      `${file}: runOperation must end with its store ${ROUTE_STORES[file]}`,
    );
  }
});

test('the writers of operations."resultJson" are a closed list, and the generic ones never touch a snapshot key', () => {
  const WRITERS = [
    'lib/automation-transactions.ts', // internalOperation: ticket relations and task templates (ids and counters)
    'lib/inbound-email-jobs.ts', // publicInboundJob: an explicit allowlist of the job
    'lib/knowledge.ts', // articleView: an article row without ownerId
    'lib/member-erasure.ts', // the cleanup itself
    'lib/service-context.ts', // view(): company profiles, sites, assets, services, contracts
    'lib/ticket-mutations.ts', // runOperation
  ];
  const writes = /UPDATE operations[^`'"]*SET "resultJson"|INSERT INTO operations/;
  const found = ['app', 'lib'].flatMap(sourceFiles).filter(file => writes.test(readFileSync(file, 'utf8')));
  assert.deepEqual(found.sort(), WRITERS, 'a new writer of operations must be reviewed here');
  // The generic writers never mention a snapshot key nor read whole member, ticket or access-request rows (the only
  // tables with those columns, below).
  const GENERIC = [
    'lib/automation-transactions.ts',
    'lib/inbound-email-jobs.ts',
    'lib/knowledge.ts',
    'lib/service-context.ts',
  ];
  for (const file of GENERIC) {
    const source = readFileSync(file, 'utf8');
    for (const key of FORBIDDEN) assert.ok(!source.includes(key), `${file} mentions ${key}`);
    assert.doesNotMatch(source, /SELECT \* FROM (members|tickets|"accessRequests")\b/, file);
  }
  // internalOperation stores what its callers return: { id, created } (ticket relations) and { created, templateId,
  // templateVersion } (task templates). A new caller must be reviewed here; the known ones never name a snapshot key.
  const INTERNAL = ['lib/automation.ts', 'lib/ticket-relations.ts'];
  const callers = ['app', 'lib']
    .flatMap(sourceFiles)
    .filter(file =>
      callArguments(readFileSync(file, 'utf8'), 'internalOperation').some(args => args.startsWith('tx,')),
    );
  assert.deepEqual(callers.sort(), INTERNAL, 'a new caller of internalOperation must be reviewed here');
  for (const file of INTERNAL) {
    const source = readFileSync(file, 'utf8');
    for (const key of FORBIDDEN) assert.ok(!source.includes(key), `${file} mentions ${key}`);
  }
  assert.match(
    readFileSync('lib/ticket-relations.ts', 'utf8'),
    /return \{ id, created: true \};\n {4}\}\);\n {2}\}\);/,
  );
  assert.match(
    readFileSync('lib/automation.ts', 'utf8'),
    /return \{ created, templateId: template\.id, templateVersion: template\.version \};\n {4}\}\);/,
  );
  const schema = readFileSync('db/schema.ts', 'utf8');
  const tablesWith = [...schema.matchAll(/export const (\w+) = pgTable\(/g)]
    .map((match, i, all) => [match[1], schema.slice(match.index, all[i + 1]?.index)] as const)
    .filter(([, body]) => FORBIDDEN.some(key => body.includes(`${key}: text(`)))
    .map(([name]) => name);
  assert.deepEqual(tablesWith, ['members', 'tickets', 'accessRequests']);
});

// --- runOperation over a fake transaction -------------------------------------------------------------------------

function actor(role: AccessContext['role'], id = `member-${role}`): AccessContext {
  return {
    organizationId: 'daybook',
    ownerId: 'owner-a',
    userId: `user-${role}`,
    role,
    member: {
      id,
      name: role,
      email: `${role}@example.test`,
      role,
      status: 'active',
      hasAccount: true,
      customerCompanyId: null,
      companyAccess: 'own',
      createdAt: TICKET_ROW.createdAt,
      updatedAt: TICKET_ROW.createdAt,
    },
  };
}
/**
 * runOperation over a fake transaction: `stored` is operations."resultJson", `live` the ticket row a replay locks.
 * Returns the answer, or the error, and the state after the call.
 */
async function operation<T, R>(options: {
  who: AccessContext;
  kind: string;
  payload: unknown;
  stored?: string;
  live?: Record<string, unknown>;
  work: () => Promise<T>;
  present?: (result: T, fresh: AccessContext, live?: object) => R;
  store: (result: T) => unknown;
}) {
  const state = { stored: options.stored ?? 'null', writes: 0, ticketLocks: 0 };
  const transaction = mock.method(Database.prototype, 'transaction', async (inner: (tx: PoolClient) => unknown) => {
    const tx = {
      async query(sql: string, values: unknown[] = []) {
        let rows: unknown[] = [];
        if (/FROM members WHERE id=\$1/.test(sql))
          rows = [{ ...options.who.member, ownerId: 'owner-a', organizationId: 'daybook', userId: options.who.userId }];
        else if (/SELECT \* FROM operations/.test(sql))
          rows = [
            {
              ownerId: 'owner-a',
              memberId: options.who.member.id,
              kind: options.kind,
              requestHash: operationHash(options.payload),
              resultJson: state.stored,
            },
          ];
        else if (/^UPDATE operations/.test(sql)) {
          state.writes += 1;
          state.stored = String(values[0]);
        } else if (/SELECT \* FROM tickets WHERE id=\$1/.test(sql)) {
          state.ticketLocks += 1;
          rows = [{ ...(options.live ?? TICKET_ROW) }];
        }
        return { rows, rowCount: rows.length };
      },
    };
    return inner(tx as unknown as PoolClient);
  });
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none';
  try {
    const answer = await runOperation(
      options.who,
      'op-1',
      options.kind,
      options.payload,
      options.work,
      options.present ?? (result => result as unknown as R),
      options.store,
    ).then(
      value => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    return { ...answer, state };
  } finally {
    transaction.mock.restore();
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
}

test('runOperation removes the snapshot keys from what it stores even if a store lets them through', async () => {
  const result = await operation({
    who: actor('agent'),
    kind: 'qa',
    payload: { qa: 1 },
    work: async () => ({ ticket: { ...TICKET_ROW }, member: { ...MEMBER_ROW }, list: [{ ...MEMBER_ROW }] }),
    store: value => value,
  });
  assert.equal(result.error, null);
  assert.equal(result.state.writes, 1);
  assert.deepEqual(leaked(JSON.parse(result.state.stored)), []);
  for (const value of ['Jefa de finanzas', 'Finanzas', 'area-1'])
    assert.ok(!result.state.stored.includes(`"${value}"`), `operations keeps ${value}`);
  // The rest stays: the replay still finds the ticket id and the names.
  const stored = JSON.parse(result.state.stored);
  assert.equal(stored.ticket.id, 7);
  assert.equal(stored.member.name, 'Rosa');
  // The answer of the first time is not touched by the net (present receives the result of the work).
  assert.equal((result.value as { member: { jobTitle: string } }).member.jobTitle, 'Jefa de finanzas');
});

/** The survey as app/api/tickets/[id]/satisfaction/route.ts calls runOperation. */
const surveyPayload = { ticketId: 7, operationId: 'op-1', satisfactionId: 'sat-1', score: 5, comment: 'Gracias' };
const survey = (options: { stored?: string; live?: Record<string, unknown>; who?: AccessContext }) =>
  operation({
    who: options.who ?? actor('client', 'member-client'),
    kind: 'satisfaction',
    payload: surveyPayload,
    stored: options.stored,
    live: options.live,
    work: async () => ({ ticket: { ...TICKET_ROW }, satisfaction: { ...SATISFACTION } }),
    store: storedSatisfactionResult,
  });

test('I-2b: the survey stores { ticket: { id }, satisfaction }; its replay answers the survey and re-checks the ACL', async () => {
  const first = await survey({});
  assert.equal(first.error, null);
  assert.deepEqual(JSON.parse(first.state.stored), { ticket: { id: 7 }, satisfaction: SATISFACTION });
  assert.equal(first.state.ticketLocks, 0, 'the work is the fake: no lock on the first time');

  // Replay while the client still has access: the same survey, and the ticket was locked again with the current ACL.
  const replay = await survey({ stored: first.state.stored });
  assert.equal(replay.error, null);
  assert.deepEqual((replay.value as { satisfaction: unknown }).satisfaction, SATISFACTION);
  assert.equal(replay.state.ticketLocks, 1, 'the replay locks the current ticket');
  assert.equal(replay.state.writes, 0);

  // Replay after the ticket changed requester: the current ACL refuses it (404), the stored copy does not matter.
  const moved = await survey({
    stored: first.state.stored,
    live: { ...TICKET_ROW, requesterMemberId: 'member-other' },
  });
  assert.ok(moved.error instanceof ApiError && moved.error.status === 404, String(moved.error));

  // An old-format row (the full ticket) is replayed with the same check.
  const old = JSON.stringify({ ticket: TICKET_ROW, satisfaction: SATISFACTION });
  const oldMoved = await survey({ stored: old, live: { ...TICKET_ROW, requesterMemberId: 'member-other' } });
  assert.ok(oldMoved.error instanceof ApiError && oldMoved.error.status === 404, String(oldMoved.error));
  // And the row the erasure leaves ({ ticket: { id } }) too.
  const cleaned = JSON.stringify({ ticket: { id: 7 }, satisfaction: SATISFACTION });
  const cleanedMoved = await survey({ stored: cleaned, live: { ...TICKET_ROW, requesterMemberId: 'member-other' } });
  assert.ok(cleanedMoved.error instanceof ApiError && cleanedMoved.error.status === 404, String(cleanedMoved.error));
});

test('m-1: a replayed ticket answers the requester name and email of the live row, not the stored ones', () => {
  const saved = { ticket: { ...TICKET_ROW, requesterName: 'Rosa', requesterEmail: 'rosa@example.test' } };
  const live = { ...TICKET_ROW, requesterName: 'Persona eliminada', requesterEmail: 'eliminada-x@eliminada.invalid' };
  for (const role of ['owner', 'agent', 'client'] as const) {
    const answer = presentTicketResult(saved, actor(role), live).ticket as unknown as Record<string, unknown>;
    assert.equal(answer.requesterName, 'Persona eliminada', role);
    assert.equal(answer.requesterEmail, 'eliminada-x@eliminada.invalid', role);
  }
  // The first answer (no live row) is the result itself.
  const first = presentTicketResult(saved, actor('agent')).ticket as unknown as Record<string, unknown>;
  assert.equal(first.requesterName, 'Rosa');
});

// --- the erasure ----------------------------------------------------------------------------------------------------

async function eraseWithFakeTx() {
  const calls: { sql: string; values: unknown[] }[] = [];
  const tx = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values });
      const rows = /^SELECT \* FROM members WHERE id=\$1/.test(sql)
        ? [{ id: 'member-rosa', role: 'client', name: 'Rosa', email: 'rosa@example.test', userId: null }]
        : [];
      return { rows, rowCount: rows.length };
    },
  };
  const access = {
    organizationId: 'org-a',
    ownerId: 'owner-a',
    userId: 'user-owner',
    role: 'owner',
    member: { id: 'member-owner', name: 'Owner', email: 'owner@example.test', role: 'owner', status: 'active' },
  } as unknown as AccessContext;
  await eraseMemberInTransaction(tx as unknown as Pick<PoolClient, 'query'>, access, 'member-rosa', '2026-12-25');
  return calls;
}

test('I-2b: the erasure reduces the old survey rows of that person to { ticket: { id }, satisfaction }', async () => {
  const calls = await eraseWithFakeTx();
  const cleanups = calls.filter(call => /^UPDATE operations\b/.test(call.sql));
  assert.equal(cleanups.length, 2, 'the creations and the surveys');
  const [creations, surveys] = cleanups;
  assert.match(creations.sql, /o\.kind='ticket'/);
  const sql = surveys.sql.replace(/\s+/g, ' ');
  // Found by the index operations_scope (ownerId, memberId, kind): only this person's surveys in this workspace.
  assert.match(sql, /WHERE o\."ownerId"=\$1 AND o\."memberId"=\$2 AND o\.kind='satisfaction'/);
  assert.deepEqual(surveys.values, ['owner-a', 'member-rosa']);
  // The new value: the ticket id (the replay locks the ticket with it, so the ACL is re-checked) and the survey.
  assert.match(
    sql,
    /SET "resultJson"=jsonb_build_object\('ticket', jsonb_build_object\('id', o\."resultJson"::jsonb->'ticket'->'id'\), 'satisfaction', o\."resultJson"::jsonb->'satisfaction'\)::text/,
  );
  // Only rows with a numeric ticket id (never one the replay could not lock again), and only those that still carry
  // more than the id: a new or already clean row is not rewritten; one in progress ('null') neither.
  assert.match(sql, /o\."resultJson"<>'null'/);
  assert.match(sql, /jsonb_typeof\(o\."resultJson"::jsonb->'ticket'->'id'\)='number'/);
  assert.match(sql, /\(o\."resultJson"::jsonb->'ticket'\) - 'id' <> '\{\}'::jsonb/);
  // After the tickets are anonymized, as the creations.
  const ticketsAt = calls.findIndex(call => /^UPDATE tickets SET "requesterName"=\$1/.test(call.sql));
  assert.ok(calls.indexOf(surveys) > calls.indexOf(creations) && calls.indexOf(creations) > ticketsAt);
});

test('the documentation no longer says the snapshot lives only in tickets, and names the survey', () => {
  const mutations = readFileSync('lib/ticket-mutations.ts', 'utf8');
  assert.doesNotMatch(mutations, /the snapshot lives only in tickets/);
  const doc = readFileSync('docs/AISLAMIENTO.md', 'utf8');
  assert.match(doc, /kind='satisfaction'/);
  assert.match(doc, /\{ ticket: \{ id \}, satisfaction \}/);
});
