/**
 * F1 — categoría, cargo y área del usuario. Sin base: validadores (categoría fuera de rango, cargo de más de 160
 * caracteres, área de otro espacio), la regla «solo cuentas de usuario», el detalle que queda en la auditoría y los
 * esquemas de la API de áreas y de personas. Las pruebas con PostgreSQL real están en
 * scripts/check-tenant-isolation-database.mjs (caso member-areas) y en el canario.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import type { PoolClient } from 'pg';
import type { AccessContext } from '../lib/access';
import {
  AREA_NAME_MAX,
  DEFAULT_MEMBER_ATTRIBUTES,
  JOB_TITLE_MAX,
  MAX_AREAS,
  USER_TIER_LABELS,
  areaIdSchema,
  attributeAuditDetail,
  attributeChanges,
  createAreaSchema,
  jobTitleSchema,
  nextMemberAttributes,
  patchAreaSchema,
  tierFromText,
  userTierSchema,
} from '../lib/member-attributes-model';
import { recordMemberAttributeChanges, resolveMemberAttributes } from '../lib/members';
import { recordSecurityEvent } from '../lib/security';
import { inviteMemberSchema, patchMemberSchema } from '../lib/server';
import { WORKSPACE_ROUTE_REGISTRY } from '../lib/workspace-route-registry';
import { TENANT_ISOLATION_MANIFEST } from './tenant-isolation-manifest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const AREA_A = '11111111-1111-4111-8111-111111111111',
  AREA_B = '22222222-2222-4222-8222-222222222222',
  ARCHIVED_A = '33333333-3333-4333-8333-333333333333';

type Call = { sql: string; values: unknown[] };
/** Workspace A's areas only: an id of another workspace (B) is simply not there for A's ownerId. */
function areasOfA() {
  const calls: Call[] = [];
  const rows: Record<string, { id: string; ownerId: string; archived: boolean }> = {
    [AREA_A]: { id: AREA_A, ownerId: 'owner-a', archived: false },
    [ARCHIVED_A]: { id: ARCHIVED_A, ownerId: 'owner-a', archived: true },
    [AREA_B]: { id: AREA_B, ownerId: 'owner-b', archived: false },
  };
  const tx = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      const row = rows[String(values[0])];
      const found = row && row.ownerId === values[1] ? [{ id: row.id, archived: row.archived }] : [];
      return { rows: found, rowCount: found.length };
    },
  } as unknown as PoolClient;
  return { tx, calls };
}
function access(role: string): AccessContext {
  const member = { id: `${role}-a`, name: role, role, status: 'active', customerCompanyId: null, companyAccess: 'own' };
  return {
    organizationId: 'org-a',
    ownerId: 'owner-a',
    userId: `user-${role}`,
    role,
    member,
  } as unknown as AccessContext;
}
const rejectsWith = (status: number, pattern?: RegExp) => (error: { status?: number; message?: string }) => {
  assert.equal(error?.status, status, error?.message);
  if (pattern) assert.match(String(error.message), pattern);
  return true;
};

test('the category is Baja, Normal or Alta; anything else is refused with a message that names them', () => {
  assert.deepEqual(USER_TIER_LABELS, { low: 'Baja', normal: 'Normal', high: 'Alta' });
  for (const tier of ['low', 'normal', 'high']) assert.equal(userTierSchema.parse(tier), tier);
  for (const bad of ['urgent', 'alta', 'HIGH', '', null, 2]) {
    const result = userTierSchema.safeParse(bad);
    assert.equal(result.success, false, String(bad));
    assert.match(result.error!.issues[0].message, /Baja, Normal o Alta/);
  }
  assert.equal(DEFAULT_MEMBER_ATTRIBUTES.userTier, 'normal');
});

test('the job title is free text up to 160 characters; empty means none', () => {
  assert.equal(JOB_TITLE_MAX, 160);
  assert.equal(jobTitleSchema.parse('  Jefe de bodega  '), 'Jefe de bodega');
  assert.equal(jobTitleSchema.parse(''), null);
  assert.equal(jobTitleSchema.parse('   '), null);
  assert.equal(jobTitleSchema.parse(null), null);
  assert.equal(jobTitleSchema.parse('x'.repeat(160)), 'x'.repeat(160));
  const tooLong = jobTitleSchema.safeParse('x'.repeat(161));
  assert.equal(tooLong.success, false);
  assert.match(tooLong.error!.issues[0].message, /160/);
});

test('an area id is a UUID or nothing', () => {
  assert.equal(areaIdSchema.parse(AREA_A), AREA_A);
  assert.equal(areaIdSchema.parse(''), null);
  assert.equal(areaIdSchema.parse(null), null);
  assert.equal(areaIdSchema.safeParse('finanzas').success, false);
});

test('the invite and member schemas accept the three fields and nothing more', () => {
  const invite = inviteMemberSchema.parse({
    name: 'Rosa',
    email: 'ROSA@EMPRESA.CL',
    role: 'client',
    userTier: 'high',
    jobTitle: 'Gerenta',
    areaId: AREA_A,
  });
  assert.deepEqual([invite.userTier, invite.jobTitle, invite.areaId], ['high', 'Gerenta', AREA_A]);
  assert.equal(
    inviteMemberSchema.safeParse({ name: 'R', email: 'r@x.cl', role: 'client', userTier: 'top' }).success,
    false,
  );
  assert.equal(
    inviteMemberSchema.safeParse({ name: 'R', email: 'r@x.cl', role: 'client', jobTitle: 'x'.repeat(161) }).success,
    false,
  );
  assert.deepEqual(patchMemberSchema.parse({ userTier: 'low' }), { userTier: 'low' });
  assert.deepEqual(patchMemberSchema.parse({ jobTitle: '', areaId: '' }), { jobTitle: null, areaId: null });
  assert.equal(patchMemberSchema.safeParse({ userTier: 'urgent' }).success, false);
  assert.equal(patchMemberSchema.safeParse({ areaName: 'Finanzas' }).success, false);
});

test('only user accounts carry the attributes: a non-default value for the team is refused, a conversion resets them', () => {
  const current = { userTier: 'high' as const, jobTitle: 'Gerenta', areaId: AREA_A };
  // A client keeps what is not sent and takes what is.
  assert.deepEqual(nextMemberAttributes('client', current, { jobTitle: null }), {
    attributes: { userTier: 'high', jobTitle: null, areaId: AREA_A },
    problem: null,
  });
  // Staff: explicit values are refused (400 in the route), so nobody believes they set a category on an agent.
  for (const input of [{ userTier: 'high' as const }, { jobTitle: 'Analista' }, { areaId: AREA_A }])
    assert.match(
      nextMemberAttributes('agent', DEFAULT_MEMBER_ATTRIBUTES, input).problem ?? '',
      /solo a cuentas de usuario/,
    );
  // The defaults themselves are accepted for staff (a form may send them).
  assert.deepEqual(nextMemberAttributes('admin', DEFAULT_MEMBER_ATTRIBUTES, { userTier: 'normal', jobTitle: null }), {
    attributes: DEFAULT_MEMBER_ATTRIBUTES,
    problem: null,
  });
  // A client turned into staff loses them (like the company), and the change is audited.
  assert.deepEqual(nextMemberAttributes('agent', current, {}), {
    attributes: DEFAULT_MEMBER_ATTRIBUTES,
    problem: null,
  });
});

test('the changes list only what changed, with the old and the new value (what the UPDATE writes)', () => {
  assert.deepEqual(attributeChanges(DEFAULT_MEMBER_ATTRIBUTES, DEFAULT_MEMBER_ATTRIBUTES), []);
  assert.deepEqual(
    attributeChanges(DEFAULT_MEMBER_ATTRIBUTES, { userTier: 'high', jobTitle: 'Gerenta', areaId: null }),
    [
      { field: 'userTier', before: 'normal', after: 'high' },
      { field: 'jobTitle', before: null, after: 'Gerenta' },
    ],
  );
});

// I-1 (revisión r1): securityAudit es inmutable (security_audit_immutable) y el borrado de una persona tiene que poder
// eliminar su cargo. El cargo es texto libre de la persona, así que la auditoría guarda solo que cambió.
test('the audit detail never carries the job title: only that it changed, without the text or a hash', () => {
  const before = { userTier: 'normal', jobTitle: 'Jefa de bodega norte', areaId: null } as const;
  const after = { userTier: 'high', jobTitle: 'Gerenta de finanzas', areaId: AREA_A } as const;
  const detail = attributeAuditDetail(attributeChanges(before, after));
  assert.deepEqual(detail, {
    attributes: {
      userTier: { before: 'normal', after: 'high' },
      jobTitle: { changed: true },
      areaId: { before: null, after: AREA_A },
    },
  });
  // Only the title changed (also when it is cleared): only that it changed. Nothing changed: no detail.
  assert.deepEqual(attributeAuditDetail(attributeChanges(before, { ...before, jobTitle: null })), {
    attributes: { jobTitle: { changed: true } },
  });
  assert.equal(attributeAuditDetail([]), undefined);
  const text = JSON.stringify(detail);
  for (const title of [before.jobTitle, after.jobTitle]) assert.ok(!text.includes(title), title);
  assert.doesNotMatch(text, /[0-9a-f]{32,}/, 'no hash of the title');
});

test('every path that audits attributes writes no job title to securityAudit.detailJson', async () => {
  const title = 'Supervisora de turno noche';
  const writes: unknown[][] = [];
  const tx = {
    query: async (sql: string, values: unknown[] = []) => {
      if (/INSERT INTO "securityAudit"/.test(sql)) writes.push(values);
      return { rows: [], rowCount: 0 };
    },
  } as unknown as PoolClient;
  // Invitation, CSV import and access request (pre-filled title): from the defaults to a title.
  await recordMemberAttributeChanges(tx, access('admin'), 'member-1', DEFAULT_MEMBER_ATTRIBUTES, {
    ...DEFAULT_MEMBER_ATTRIBUTES,
    jobTitle: title,
    userTier: 'low',
  });
  // A change: from a title to another one.
  await recordMemberAttributeChanges(
    tx,
    access('admin'),
    'member-1',
    { ...DEFAULT_MEMBER_ATTRIBUTES, jobTitle: title },
    { ...DEFAULT_MEMBER_ATTRIBUTES, jobTitle: `${title} 2` },
  );
  assert.equal(writes.length, 2);
  for (const values of writes) {
    assert.ok(!JSON.stringify(values).includes(title), JSON.stringify(values));
    assert.match(String(values.at(-1)), /"jobTitle":\{"changed":true\}/);
  }
  // The audit writer itself refuses a detail with the text of a job title, whoever builds it.
  await assert.rejects(
    recordSecurityEvent(tx, access('admin'), 'member_permissions_changed', 'member-1', {
      attributes: [{ field: 'jobTitle', before: null, after: title }],
    }),
    /cargo/,
  );
  await assert.rejects(
    recordSecurityEvent(tx, access('admin'), 'member_permissions_changed', 'member-1', { jobTitle: title }),
    /cargo/,
  );
  assert.equal(writes.length, 2, 'nothing written for a refused detail');
});

test('the only writers of an audit detail are the attribute builder and the area catalog', () => {
  // A fifth argument to recordSecurityEvent is a detailJson: any new writer has to be reviewed for personal data.
  /** The number of top-level arguments of each call `recordSecurityEvent(…)` (the declaration excluded). */
  const argumentCounts = (source: string) =>
    [...source.matchAll(/(?<!function )recordSecurityEvent\(/g)].map(match => {
      let depth = 1,
        count = 1,
        index = match.index + match[0].length,
        empty = true;
      for (; depth > 0 && index < source.length; index++) {
        const char = source[index];
        if ('([{'.includes(char)) depth++;
        else if (')]}'.includes(char)) depth--;
        else if (char === ',' && depth === 1) count++;
        if (depth > 0 && !/\s/.test(char)) empty = false;
      }
      // A trailing comma (prettier) does not add an argument.
      const inner = source.slice(match.index + match[0].length, index - 1).trim();
      return empty ? 0 : inner.endsWith(',') ? count - 1 : count;
    });
  const writers = ['lib', 'app'].flatMap(dir =>
    readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true, encoding: 'utf8' })
      .filter(file => /\.tsx?$/.test(file))
      .map(file => `${dir}/${file}`)
      .filter(file => argumentCounts(read(file)).some(count => count >= 5)),
  );
  assert.deepEqual(writers.sort(), ['lib/member-areas.ts', 'lib/members.ts']);
  assert.deepEqual(argumentCounts("recordSecurityEvent(tx, a, 'x', `t:${id}`, {\n  area: { a: 1, b: 2 },\n});"), [5]);
  assert.deepEqual(argumentCounts("x(() => recordSecurityEvent(tx, a, 'x'));"), [3]);
  const members = read('lib/members.ts');
  assert.doesNotMatch(members, /\{ attributes: change/);
  assert.equal(members.match(/attributeAuditDetail\(/g)?.length, 2);
});

test('the CSV category accepts Baja/Normal/Alta in any case or accent, and the internal names', () => {
  for (const [text, tier] of [
    ['Baja', 'low'],
    ['NORMAL', 'normal'],
    [' alta ', 'high'],
    ['low', 'low'],
    ['high', 'high'],
  ] as const)
    assert.equal(tierFromText(text), tier, text);
  for (const text of ['Urgente', 'media', 'x']) assert.equal(tierFromText(text), null, text);
});

test('an area of another workspace is refused: read by ownerId with FOR SHARE, answered as not found', async () => {
  const admin = access('admin');
  // Own active area: accepted, and the row is share-locked so it cannot be archived until this write commits.
  const own = areasOfA();
  assert.deepEqual(
    await resolveMemberAttributes(own.tx, admin, {
      role: 'client',
      current: DEFAULT_MEMBER_ATTRIBUTES,
      input: { areaId: AREA_A, userTier: 'high', jobTitle: 'Gerenta' },
    }),
    { userTier: 'high', jobTitle: 'Gerenta', areaId: AREA_A },
  );
  assert.equal(own.calls.length, 1);
  assert.match(own.calls[0].sql, /FROM "memberAreas" WHERE id=\$1 AND "ownerId"=\$2 FOR SHARE/);
  assert.deepEqual(own.calls[0].values, [AREA_A, 'owner-a']);
  // B's area, through A's context: 400 «Selecciona un área de este espacio», the same as an unknown id.
  for (const areaId of [AREA_B, '44444444-4444-4444-8444-444444444444'])
    await assert.rejects(
      resolveMemberAttributes(areasOfA().tx, admin, {
        role: 'client',
        current: DEFAULT_MEMBER_ATTRIBUTES,
        input: { areaId },
      }),
      rejectsWith(400, /área de este espacio/),
    );
  // An archived area is refused for a new assignment, but a person already in it keeps it.
  await assert.rejects(
    resolveMemberAttributes(areasOfA().tx, admin, {
      role: 'client',
      current: DEFAULT_MEMBER_ATTRIBUTES,
      input: { areaId: ARCHIVED_A },
    }),
    rejectsWith(400, /archivada/),
  );
  assert.equal(
    (
      await resolveMemberAttributes(areasOfA().tx, admin, {
        role: 'client',
        current: { ...DEFAULT_MEMBER_ATTRIBUTES, areaId: ARCHIVED_A },
        input: { jobTitle: 'Gerenta' },
      })
    ).areaId,
    ARCHIVED_A,
  );
  // No area, no read.
  const none = areasOfA();
  await resolveMemberAttributes(none.tx, admin, { role: 'client', current: DEFAULT_MEMBER_ATTRIBUTES, input: {} });
  assert.equal(none.calls.length, 0);
  // Staff with attributes: 400 before any read; an agent or a client can never set them.
  await assert.rejects(
    resolveMemberAttributes(areasOfA().tx, admin, {
      role: 'agent',
      current: DEFAULT_MEMBER_ATTRIBUTES,
      input: { jobTitle: 'X' },
    }),
    rejectsWith(400),
  );
  for (const role of ['agent', 'client'])
    await assert.rejects(
      resolveMemberAttributes(areasOfA().tx, access(role), {
        role: 'client',
        current: DEFAULT_MEMBER_ATTRIBUTES,
        input: { userTier: 'high' },
      }),
      rejectsWith(403),
    );
});

test('the area API: names up to 80 characters, at most 100 areas, archive instead of delete, expectedVersion', () => {
  assert.equal(AREA_NAME_MAX, 80);
  assert.equal(MAX_AREAS, 100);
  assert.deepEqual(createAreaSchema.parse({ name: '  Finanzas   y  control ' }), { name: 'Finanzas y control' });
  for (const name of ['', '   ', 'x'.repeat(81)]) assert.equal(createAreaSchema.safeParse({ name }).success, false);
  assert.equal(createAreaSchema.safeParse({ name: 'A', ownerId: 'x' }).success, false);
  assert.deepEqual(patchAreaSchema.parse({ expectedVersion: 2, archived: true }), {
    expectedVersion: 2,
    archived: true,
  });
  assert.equal(patchAreaSchema.safeParse({ archived: true }).success, false, 'expectedVersion is required');
  assert.equal(patchAreaSchema.safeParse({ expectedVersion: 0 }).success, false, 'a change is required');
  // There is no DELETE: an area is archived, so a person keeps pointing at it.
  const collection = read('app/api/areas/route.ts'),
    item = read('app/api/areas/[id]/route.ts');
  assert.match(collection, /export async function GET/);
  assert.match(collection, /export async function POST/);
  assert.match(item, /export async function PATCH/);
  assert.doesNotMatch(item + collection, /export async function DELETE/);
  // Reading is for the team (requireStaff); writing re-checks the administrator inside the transaction (lib).
  assert.match(collection, /requireStaff\(await requireAccess\(request\)\)/);
  const lib = read('lib/member-areas.ts');
  assert.match(lib, /acquireTicketWorkLock\(tx, access\.ownerId\)/);
  assert.match(lib, /requireAdmin\(await lockAccess\(tx, access\)\)/);
});

test('the area routes are dispatched per workspace and covered by the member-areas isolation case', () => {
  const patterns = WORKSPACE_ROUTE_REGISTRY.map(entry => entry.pattern);
  assert.ok(patterns.some(pattern => pattern.test('areas')));
  assert.ok(patterns.some(pattern => pattern.test('areas/123')));
  for (const route of ['areas', 'areas/[id]', 'members', 'members/[id]'])
    assert.ok(TENANT_ISOLATION_MANIFEST[route]?.cases?.includes('member-areas'), route);
});

test('the member routes go through the attribute rules and record the old and the new value', () => {
  const invite = read('app/api/members/route.ts'),
    patch = read('app/api/members/[id]/route.ts'),
    members = read('lib/members.ts');
  assert.match(invite, /resolveMemberAttributes\(tx, fresh,/);
  assert.match(invite, /recordMemberAttributeChanges\(tx, fresh,/);
  assert.match(patch, /updateMember\(/);
  assert.match(members, /resolveMemberAttributes\(tx, fresh,/);
  assert.match(members, /'member_permissions_changed', id, detail/);
  // No wildcard reaches a response: the routes answer with the staff projection of explicit columns.
  assert.doesNotMatch(invite + members, /RETURNING \*/);
});
