/**
 * F1 — the category of a user (members."userTier") never reaches a client: not in the viewer of /api/workspace, not
 * in a list of people, not in the portal nor in the mobile app. The job title and the area are the person's own and may
 * be shown to them. The database check (check-tenant-isolation-database.mjs, canary-reads) walks every canary answer of
 * the clients for the key; these tests pin the projections and the routes that build a client's answers.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { publicMember, staffMember, type AccessContext, type MemberRecord } from '../lib/access';
import { listMemberAreas } from '../lib/member-areas';
import { listWorkspaceMembers } from '../lib/members';
import { TICKET_RESPONSE_KEYS, ticketResponse } from '../lib/server';
import type { Database } from '../db/database';
import { memberSchema, ticketSchema, workspaceSchema } from '../mobile/src/data/schemas';

/** Whether `key` is a property name anywhere in what `value` serializes to (what a response would carry). */
function hasKeyDeep(value: unknown, key: string): boolean {
  const walk = (node: unknown): boolean =>
    Array.isArray(node)
      ? node.some(walk)
      : node !== null &&
        typeof node === 'object' &&
        Object.entries(node).some(([name, item]) => name === key || walk(item));
  return walk(JSON.parse(JSON.stringify(value ?? null)));
}

const row = {
  isTest: false,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Rosa',
  email: 'rosa@example.test',
  role: 'client',
  status: 'active',
  hasAccount: true,
  customerCompanyId: null,
  companyAccess: 'own',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  phone: null,
  phoneConfirmedAt: null,
  jobTitle: 'Jefa de finanzas',
  areaId: '22222222-2222-4222-8222-222222222222',
  userTier: 'high',
  organizationId: 'org-a',
  ownerId: 'owner-a',
  userId: 'user-rosa',
} as unknown as MemberRecord & { userTier: string };

function client(member = publicMember(row)): AccessContext {
  return { organizationId: 'org-a', ownerId: 'owner-a', userId: 'user-rosa', role: 'client', member };
}

test('the key walk finds a key at any depth and nothing else', () => {
  assert.equal(hasKeyDeep({ a: [{ b: { userTier: 'x' } }] }, 'userTier'), true);
  assert.equal(hasKeyDeep({ a: [{ b: { tier: 'userTier' } }] }, 'userTier'), false, 'a value is not a key');
  assert.equal(hasKeyDeep(null, 'userTier'), false);
});

test('publicMember (any answer, a client included) carries the job title and the area, never the category', () => {
  const member = publicMember(row);
  assert.equal(member.jobTitle, 'Jefa de finanzas');
  assert.equal(member.areaId, row.areaId);
  assert.equal(hasKeyDeep(member, 'userTier'), false);
  // An allowlist: the internal columns of the row never pass either.
  for (const key of ['ownerId', 'organizationId', 'userId']) assert.equal(key in member, false, key);
  // The team's projection is publicMember plus the category, nothing else.
  assert.deepEqual(staffMember(row), { ...member, userTier: 'high' });
  // A row without the column (before 0023) is Normal for the team.
  const { userTier: _tier, ...before } = row;
  void _tier;
  assert.equal(staffMember(before).userTier, 'normal');
});

test('the viewer and every access context are publicMember: the session read never carries the category', () => {
  const access = readFileSync('lib/access.ts', 'utf8');
  assert.match(access, /member: publicMember\(member\),/);
  assert.match(access, /const memberRecordColumns = `\$\{memberColumns\}, "organizationId", "ownerId", "userId"`;/);
  assert.doesNotMatch(access.match(/export const memberColumns =\s*'[^']*'/)?.[0] ?? '', /userTier/);
  const mutations = readFileSync('lib/ticket-mutations.ts', 'utf8');
  // lockAccess and snapshotAccess re-read the actor (SELECT *) and keep only publicMember of it.
  assert.match(mutations, /member: publicMember\(\{ \.\.\.row, hasAccount: true \}\)/);
  const workspace = readFileSync('app/api/workspace/route.ts', 'utf8');
  assert.match(workspace, /viewer: access\.member,/);
  assert.doesNotMatch(workspace, /staffMember|staffMemberColumns|"userTier"/);
});

test('a client asking /api/workspace receives no people and only their own area, as { id, name }', async () => {
  const untouched = {
    prepare() {
      throw new Error('a client must not read the members table');
    },
  } as unknown as Database;
  assert.deepEqual(await listWorkspaceMembers(client(), untouched), []);
  const sql: string[] = [];
  const binds: unknown[][] = [];
  const areas = {
    prepare(text: string) {
      sql.push(text);
      return {
        bind(...values: unknown[]) {
          binds.push(values);
          return { all: async () => ({ results: [{ id: row.areaId, name: 'Finanzas' }] }) };
        },
      };
    },
  } as unknown as Database;
  const own = await listMemberAreas(client(), areas);
  assert.deepEqual(own, [{ id: row.areaId, name: 'Finanzas' }]);
  assert.deepEqual(sql, ['SELECT id,name FROM "memberAreas" WHERE id=$1 AND "ownerId"=$2']);
  assert.deepEqual(binds, [[row.areaId, 'owner-a']]);
  // Without an area, no read at all.
  sql.length = 0;
  assert.deepEqual(await listMemberAreas(client({ ...publicMember(row), areaId: null }), areas), []);
  assert.equal(sql.length, 0);
  // The whole answer a client gets, put together as the route does, has no category anywhere.
  const answer = { viewer: client().member, members: [], areas: own };
  assert.equal(hasKeyDeep(answer, 'userTier'), false);
});

// m-5 (revisión F1 r1): the category is the administration's. An agent receives the people of /api/workspace without
// it (the SQL does not even read it); an owner or an admin receives it.
test('/api/workspace gives the category to the owner and the admin only, never to an agent', async () => {
  const people = (sql: string[]) =>
    ({
      prepare(text: string) {
        sql.push(text);
        return { bind: () => ({ all: async () => ({ results: [{ ...row, invitationExpiresAt: null }] }) }) };
      },
    }) as unknown as Database;
  const as = (role: 'owner' | 'admin' | 'agent'): AccessContext => ({
    ...client(),
    role,
    member: { ...client().member, role },
  });
  for (const role of ['owner', 'admin'] as const) {
    const sql: string[] = [];
    const list = await listWorkspaceMembers(as(role), people(sql));
    assert.equal((list[0] as { userTier?: string }).userTier, 'high', role);
    assert.match(sql[0], /"userTier"/, role);
  }
  const sql: string[] = [];
  const list = await listWorkspaceMembers(as('agent'), people(sql));
  assert.equal(list.length, 1);
  assert.equal(list[0].jobTitle, 'Jefa de finanzas', 'the agent still sees the job title and the area');
  assert.equal(hasKeyDeep(list, 'userTier'), false, 'an agent receives no category');
  assert.doesNotMatch(sql[0], /userTier/, 'an agent does not even read the category');
});

test('only routes that require the team answer with staffMember', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name)) files.push(path);
    }
  };
  walk('app');
  walk('lib');
  const users = files.filter(path => /\bstaffMember\(/.test(readFileSync(path, 'utf8'))).sort();
  assert.deepEqual(users, ['app/api/members/route.ts', 'lib/access.ts', 'lib/members.ts']);
  // The invitation requires an administrator before anything; lib/members.ts answers the team only.
  assert.match(readFileSync('app/api/members/route.ts', 'utf8'), /requireAdmin\(await requireAccess\(request\)\)/);
  const members = readFileSync('lib/members.ts', 'utf8');
  assert.match(members, /if \(!\['owner', 'admin', 'agent'\]\.includes\(access\.role\)\) return \[\];/);
  assert.match(members, /requireAdmin\(await lockAccess\(tx, access\)\)/);
});

test('the answer to a new ticket is an allowlist of the ticket columns, not the inserted row', () => {
  const inserted = {
    ...Object.fromEntries(TICKET_RESPONSE_KEYS.map(key => [key, `${key}-value`])),
    ownerId: 'owner-a',
    creationKey: 'operation',
    slaPolicySnapshot: '{}',
    slaStartedAt: '2026-12-01T00:00:00.000Z',
    // A column a later phase may add to tickets (F2: the priority derived from the category).
    requesterTier: 'high',
    userTier: 'high',
  };
  const answer = ticketResponse(inserted);
  assert.deepEqual(Object.keys(answer).sort(), [...TICKET_RESPONSE_KEYS].sort());
  for (const key of ['ownerId', 'creationKey', 'slaPolicySnapshot', 'slaStartedAt', 'requesterTier', 'userTier'])
    assert.equal(key in answer, false, key);
  // The keys are exactly the columns every ticket read uses (lib/server.ts ticketColumns).
  const server = readFileSync('lib/server.ts', 'utf8');
  const columns = /export const ticketColumns =\s*'([^']*)'/.exec(server)?.[1] ?? '';
  assert.deepEqual(
    columns.split(',').map(column => column.trim().replace(/"/g, '')),
    [...TICKET_RESPONSE_KEYS],
  );
  // F2: the route answers with the allowlist of the role re-read in its transaction (ticketResponseFor); the F2 test
  // scripts/mobile-ticket-priority-confidentiality.test.ts walks those answers by role. F2 r2 (I-2): what operations
  // keeps of it is storedTicketResult, the projection without the requester snapshot.
  const route = readFileSync('app/api/tickets/route.ts', 'utf8');
  assert.match(route, /\n\s+presentTicketResult,\n(?:\s+\/\/[^\n]*\n)*\s+storedTicketResult,\n\s+\);/);
  assert.match(route, /json\(\{ ticket: result\.ticket \}, 201\)/);
  assert.doesNotMatch(route, /\.\.\.publicTicket/);
});

test('the mobile app tolerates the new fields and never keeps the category', () => {
  // Its schemas strip unknown keys: a phone that has not been updated reads the new answers and drops userTier.
  const parsed = memberSchema.parse(staffMember(row));
  assert.equal(hasKeyDeep(parsed, 'userTier'), false);
  assert.equal(parsed.id, row.id);
  const ticket = ticketSchema.safeParse({
    ...Object.fromEntries(TICKET_RESPONSE_KEYS.map(key => [key, null])),
    id: 1,
    subject: 'Impresora',
    requesterName: 'Rosa',
    version: 1,
    department: 'Soporte',
    status: 'open',
    priority: 'normal',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    isTest: false,
    requesterEmail: 'rosa@example.test',
  });
  assert.ok(ticket.success, ticket.error?.message);
  const workspace = workspaceSchema.safeParse({
    viewer: publicMember(row),
    tickets: [],
    ticketCounts: { all: 0, active: 0, unassigned: 0, inProgress: 0, resolved: 0, closed: 0, mine: 0, overdue: 0 },
    alertsPage: { items: [], unreadCount: 0, nextCursor: null },
    workspaceId: 'ws',
    workspaceName: 'Espacio',
    companies: [],
    members: [staffMember({ ...row, role: 'agent', jobTitle: null, areaId: null, userTier: 'normal' })],
    areas: [{ id: row.areaId, name: 'Finanzas' }],
    settings: { brandName: 'Espacio', departments: ['Soporte'] },
  });
  assert.ok(workspace.success, workspace.error?.message);
  assert.equal(hasKeyDeep(workspace.data, 'userTier'), false);
});
