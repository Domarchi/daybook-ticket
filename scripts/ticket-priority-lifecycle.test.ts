/**
 * F2 (migración 0024): ciclo de vida de las columnas nuevas, sin base de datos. El esquema las declara; una copia
 * anterior a 0024 (y una posterior a 0023) se restaura; la exportación del negocio las incluye y el borrado de una
 * persona anonimiza la instantánea completa de sus tickets y la copia que guardaba operations (F2 r2, I-2).
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ADDED_BACKUP_COLUMNS, compatibleBackupColumns } from '../lib/backup-format';
import { BUSINESS_EXPORT_TABLES, businessExportColumns } from '../lib/business-export';
import type { PoolClient } from 'pg';
import type { AccessContext } from '../lib/access';
import { eraseMemberInTransaction } from '../lib/member-erasure';

const TICKET_COLUMNS_0024 = [
  'prioritySource',
  'requesterTier',
  'requesterJobTitle',
  'requesterAreaId',
  'requesterAreaName',
] as const;
const OUTCOME_COLUMNS_0024 = ['initialPriority', 'finalPriority'] as const;

test('db/schema.ts declares the 0024 columns and their constraints', () => {
  const schema = readFileSync('db/schema.ts', 'utf8');
  const tickets = schema.slice(
    schema.indexOf('export const tickets = pgTable('),
    schema.indexOf('export const servicePolicies'),
  );
  assert.match(tickets, /prioritySource: text\('prioritySource'\)\.notNull\(\)\.default\('default'\)/);
  for (const column of ['requesterTier', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'])
    assert.match(tickets, new RegExp(`${column}: text\\('${column}'\\),`), column);
  assert.match(
    tickets,
    /check\('tickets_priority_source', sql`\$\{t\.prioritySource\} IN \('default','tier','manual'\)`\)/,
  );
  assert.match(tickets, /check\('tickets_requester_tier', sql`\$\{t\.requesterTier\} IN \('low','normal','high'\)`\)/);
  // No foreign key from the area snapshot (areas are archived, never deleted; the name is copied beside it).
  assert.doesNotMatch(tickets, /requesterAreaId[^,]*references/);
  const outcomes = schema.slice(
    schema.indexOf('export const ticketSlaOutcomes'),
    schema.indexOf('export const messages'),
  );
  assert.match(outcomes, /initialPriority: text\('initialPriority'\),/);
  assert.match(outcomes, /finalPriority: text\('finalPriority'\),/);
  assert.match(outcomes, /check\(\s*'ticket_sla_outcomes_priorities'/);
});

test('a backup taken before 0024 (and after 0023) still restores; new backups carry the 0024 columns', () => {
  for (const column of TICKET_COLUMNS_0024) assert.ok(ADDED_BACKUP_COLUMNS.tickets?.includes(column), column);
  for (const column of OUTCOME_COLUMNS_0024)
    assert.ok(ADDED_BACKUP_COLUMNS.ticketSlaOutcomes?.includes(column), column);
  // The live columns after 0024: the old ones in their order, the new ones appended (ADD COLUMN goes last).
  const ticketsBefore = ['isTest', 'id', 'ownerId', 'subject', 'priority', 'faultGroup', 'categoryConfidence'];
  const ticketsAfter = [...ticketsBefore, ...TICKET_COLUMNS_0024];
  assert.equal(compatibleBackupColumns('tickets', ticketsAfter, ticketsBefore), true, 'after 0023, before 0024');
  assert.equal(compatibleBackupColumns('tickets', ticketsAfter, ticketsAfter), true, 'after 0024');
  // A backup older than 0015 (no classification) and than 0024 still restores.
  assert.equal(
    compatibleBackupColumns('tickets', ticketsAfter, ['isTest', 'id', 'ownerId', 'subject', 'priority']),
    true,
  );
  // Only the reviewed additions may be missing.
  assert.equal(compatibleBackupColumns('tickets', [...ticketsAfter, 'unknown'], ticketsBefore), false);
  const outcomesBefore = ['id', 'ownerId', 'ticketId', 'actorMemberId', 'startedAt', 'dueAt', 'resolvedAt'];
  assert.equal(
    compatibleBackupColumns('ticketSlaOutcomes', [...outcomesBefore, ...OUTCOME_COLUMNS_0024], outcomesBefore),
    true,
  );
  assert.equal(
    compatibleBackupColumns(
      'ticketSlaOutcomes',
      [...outcomesBefore, ...OUTCOME_COLUMNS_0024],
      [...outcomesBefore, ...OUTCOME_COLUMNS_0024],
    ),
    true,
  );
});

test('the business export carries the 0024 columns (they are read from the catalog, none is forbidden)', () => {
  const tables = BUSINESS_EXPORT_TABLES as readonly string[];
  assert.ok(tables.includes('tickets') && tables.includes('ticketSlaOutcomes'));
  assert.deepEqual(businessExportColumns(['id', ...TICKET_COLUMNS_0024]), ['id', ...TICKET_COLUMNS_0024]);
  assert.deepEqual(businessExportColumns(['id', ...OUTCOME_COLUMNS_0024]), ['id', ...OUTCOME_COLUMNS_0024]);
  // Only the administration downloads it.
  const route = readFileSync('app/api/security/export/route.ts', 'utf8');
  assert.match(route, /requireAdmin|requireOwner/);
});

/** eraseMemberInTransaction over a fake transaction that knows only the person's member row; it records every call. */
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
  await eraseMemberInTransaction(
    tx as unknown as Pick<PoolClient, 'query'>,
    access,
    'member-rosa',
    '2026-12-25T12:00:00.000Z',
  );
  return calls;
}

test('I-2: erasing a person anonymizes the whole snapshot of their tickets; the priority and its source stay', async () => {
  const calls = await eraseWithFakeTx();
  const update = calls.find(call => /^UPDATE tickets SET "requesterName"=\$1/.test(call.sql));
  assert.ok(update, 'the tickets of the person are updated');
  for (const column of ['requesterJobTitle', 'requesterTier', 'requesterAreaId', 'requesterAreaName'])
    assert.match(update.sql, new RegExp(`"${column}"=NULL`), column);
  assert.doesNotMatch(update.sql, /"priority"|"prioritySource"/, 'the priority and its source are kept');
  assert.match(update.sql, /WHERE "ownerId"=\$\d+ AND "requesterMemberId"=\$\d+/);
  assert.deepEqual(update.values.slice(-2), ['owner-a', 'member-rosa']);
});

test('I-2: erasing a person removes the job title and the category from the stored creations of their tickets', async () => {
  const calls = await eraseWithFakeTx();
  const ticketsAt = calls.findIndex(call => /^UPDATE tickets SET "requesterName"=\$1/.test(call.sql));
  const cleanAt = calls.findIndex(call => /^UPDATE operations o SET "resultJson"=/.test(call.sql));
  assert.ok(cleanAt > ticketsAt && ticketsAt >= 0, 'operations is cleaned, after the tickets');
  const { sql, values } = calls[cleanAt];
  // Only the four snapshot keys of the stored ticket, only in the creations (kind 'ticket') of this person's tickets,
  // found by primary key (operationId = the ticket's creationKey) inside this workspace: never a scan of the table.
  for (const key of ['requesterJobTitle', 'requesterTier', 'requesterAreaId', 'requesterAreaName'])
    assert.match(sql, new RegExp(`'\\{ticket,${key}\\}'`), key);
  assert.match(sql, /FROM tickets t WHERE t\."ownerId"=\$1 AND t\."requesterMemberId"=\$2/);
  assert.match(sql, /o\."operationId"=t\."creationKey" AND o\."ownerId"=\$1 AND o\.kind='ticket'/);
  // A creation still in progress ('null') or already clean is not rewritten.
  assert.match(sql, /o\."resultJson"<>'null'/);
  assert.match(sql, /\?\| ARRAY\['requesterJobTitle','requesterTier','requesterAreaId','requesterAreaName'\]/);
  assert.deepEqual(values, ['owner-a', 'member-rosa']);
});

test('the database checks cover the F2 cases the coordinator runs', () => {
  const read = (name: string) => readFileSync(`scripts/${name}`, 'utf8');
  const priority = read('check-ticket-priority-database.mjs');
  // CI only (the category change writes the append-only audit), with the shared guard.
  assert.match(priority, /assert\.ok\(databaseCi,/);
  for (const name of [
    'portal-high-with-company-policy',
    'company-a1-requester-does-not-change-a2-policy',
    'client-urgent-in-the-post-changes-nothing',
    'staff-omits-or-chooses',
    'staff-creation-answer-and-stored-operation',
    'isolation-at-creation',
    'client-patch-is-403',
    'agent-lowers-it',
    'category-change-touches-no-ticket',
    'resolve-after-lowering-keeps-high-normal',
    'requester-change-rederives-only-tier',
    'isolation-between-a-and-b',
  ])
    assert.match(priority, new RegExp(`check\\('${name}'`), name);
  // E-mail: a sender with category Alta is born high by category; a reopening reply keeps the priority in force.
  const inbound = read('check-inbound-email-database.mjs');
  assert.match(inbound, /"userTier"=\\?'high/);
  assert.match(inbound, /prioritySource: 'tier'/);
  assert.match(inbound, /\{ priority: 'normal', prioritySource: 'manual', requesterTier: 'high' \}/);
  // Erasure (F2 r2, I-2): the whole snapshot goes, the priority and its source stay; operations keeps none of it.
  const erasure = read('check-member-erasure-database.mjs');
  assert.match(
    erasure,
    /requesterJobTitle: null,\s*requesterTier: null,\s*requesterAreaId: null,\s*requesterAreaName: null,\s*priority: 'high',\s*prioritySource: 'tier'/,
  );
  assert.match(erasure, /operations keeps her job title/);
  assert.match(erasure, /JSON\.stringify\(\{ ticket: rosaTicket \}\)/, 'an operation in the format before F2 r2');
  // Recovery: a copy before 0024 restores with the defaults; the drill still refuses references outside the backup.
  const recovery = read('check-backup-recovery-database.mjs');
  assert.match(recovery, /'pre-0024-backup-restores-with-defaults'/);
  assert.match(recovery, /const prePriority = withoutPriorityColumns\(structuredClone\(recovered\)\)/);
  assert.match(recovery, /const preAreas = withoutPriorityColumns\(structuredClone\(recovered\)\)/);
  assert.match(recovery, /Backup tables reference tables outside the backup format/);
});

/** Every .ts, .tsx and .mjs file under a directory (no node_modules). */
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.name === 'node_modules'
      ? []
      : entry.isDirectory()
        ? sourceFiles(join(directory, entry.name))
        : /\.(ts|tsx|mjs)$/.test(entry.name)
          ? [join(directory, entry.name)]
          : [],
  );
}

test('m-4: ticketEvents is never purged — initialPriority is read from its first priority event', () => {
  // No code of the application deletes or truncates the ticket history (the erasure only renames the actor).
  for (const file of ['app', 'lib', 'db'].flatMap(sourceFiles)) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /DELETE\s+FROM\s+"?ticketEvents"?|TRUNCATE[^;`'"]*ticketEvents/i, file);
  }
  const erasure = readFileSync('lib/member-erasure.ts', 'utf8');
  assert.match(erasure, /UPDATE "ticketEvents" SET "actorName"=\$1 WHERE/);
  // The dependency is where the frozen outcome is computed, and the rule is written down.
  const mutations = readFileSync('lib/ticket-mutations.ts', 'utf8');
  assert.match(mutations, /FROM "ticketEvents" WHERE "ownerId"=\$1 AND "ticketId"=\$2 AND action=\\?'priority\\?'/);
  assert.match(mutations, /ticketEvents is never purged/);
  const doc = readFileSync('docs/AISLAMIENTO.md', 'utf8');
  assert.match(doc, /`ticketEvents` no se purga: `initialPriority` depende de él/);
});

/** Code without layout: one space for any run of whitespace, none after `(`, no trailing comma nor space before `)`. */
const canon = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/\(\s/g, '(')
    .replace(/,?\s\)/g, ')');
/** The text of a top-level function, from its opening line to the first line that is only `}`, without layout. */
function functionBody(source: string, opening: string): string {
  const start = source.indexOf(opening);
  assert.ok(start >= 0, `falta ${opening}`);
  const end = source.indexOf('\n}\n', start);
  return canon(source.slice(start, end < 0 ? undefined : end));
}
/** The module each imported name comes from, without the alias or extension: '@/lib/x' and '../lib/x.ts' are 'lib/x'. */
function importsOf(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, names, from] of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g))
    for (const name of names.split(',').map(item => item.replace(/^\s*type\s+/, '').trim()))
      if (name)
        found.set(
          name,
          from
            .replace(/^@\//, '')
            .replace(/^\.\.\//, '')
            .replace(/\.ts$/, ''),
        );
  return found;
}

test('I-4: createLikeTheRoute (the database check) runs the same functions as the route, with the same calls, in the same order', () => {
  const routeSource = readFileSync('app/api/tickets/route.ts', 'utf8');
  const checkSource = readFileSync('scripts/check-ticket-priority-database.mjs', 'utf8');
  const route = functionBody(routeSource, 'export async function POST(');
  const check = functionBody(checkSource, 'async function createLikeTheRoute(');
  // The same library functions, from the same modules.
  const SHARED = [
    'createTicketSchema',
    'runOperation',
    'getSettingsInTransaction',
    'lockTicketRequester',
    'getEffectiveServicePolicy',
    'creationPriority',
    'resolutionDeadline',
    'presentTicketResult',
    'storedTicketResult',
  ];
  const routeImports = importsOf(routeSource),
    checkImports = importsOf(checkSource);
  for (const name of SHARED) {
    assert.ok(routeImports.has(name), `la ruta no importa ${name}`);
    assert.equal(checkImports.get(name), routeImports.get(name), `${name} viene de otro módulo`);
  }
  // The calls that decide the requester, the policy, the priority and the deadline, written the same in both
  // (whitespace aside): a change in the route that the check does not copy fails here.
  const CALLS = [
    "runOperation(access, data.operationId, 'ticket', data, async (tx, fresh) => {",
    'const settings = await getSettingsInTransaction(tx, access.ownerId);',
    "const client = fresh.role === 'client';",
    'const locked = await lockTicketRequester(tx, access.ownerId, client ? fresh.member.id : data.requesterMemberId);',
    'requesterMemberId: client ? fresh.member.id : ',
    'requesterName: client ? fresh.member.name : data.requesterName || ',
    'requesterEmail: client ? fresh.member.email : data.requesterEmail || ',
    'customerCompanyId: client ? fresh.member.customerCompanyId : ',
    'if (!client && data.requesterMemberId) {',
    'requesterMemberId: row.id, requesterName: row.name, requesterEmail: row.email, customerCompanyId: row.customerCompanyId',
    'const policy = await getEffectiveServicePolicy(tx, access.ownerId, requester.customerCompanyId, settings.slaHours);',
    'const snapshot = locked.snapshot;',
    'const { priority, prioritySource } = creationPriority(fresh.role, data.priority, snapshot.requesterTier);',
    'const now = new Date().toISOString();',
    'const dueAt = resolutionDeadline(now, priority, policy);',
    'presentTicketResult,',
    'storedTicketResult);',
  ];
  for (const call of CALLS) {
    assert.ok(route.includes(canon(call)), `la ruta ya no tiene: ${call}`);
    assert.ok(check.includes(canon(call)), `createLikeTheRoute no copia: ${call}`);
  }
  // Both return the inserted row; the account the team names is refused by the same rule (in the route, its helper).
  assert.match(route, /const ticket = rows\[0\];.* return \{ ticket \};/);
  assert.match(check, /return \{ ticket: rows\[0\] \};/);
  const RULE =
    "if (!row || row.role !== 'client' || row.status === 'revoked') throw new ApiError(400, 'Selecciona una cuenta de cliente habilitada.');";
  assert.ok(canon(routeSource).includes(RULE), 'la regla de la cuenta cambió en la ruta');
  assert.ok(route.includes('const row = enabledClient(locked.member);'));
  assert.ok(check.includes(`const row = locked.member; ${RULE}`), 'createLikeTheRoute no copia la regla de la cuenta');
  // In the same order (first occurrence of each step).
  const STEPS = [
    'runOperation(',
    'getSettingsInTransaction(',
    'lockTicketRequester(',
    'getEffectiveServicePolicy(',
    'creationPriority(',
    'resolutionDeadline(',
    'INSERT INTO tickets',
    'presentTicketResult,',
    'storedTicketResult)',
  ];
  for (const [name, body] of [
    ['route', route],
    ['createLikeTheRoute', check],
  ] as const) {
    const order = STEPS.map(step => body.indexOf(step));
    assert.ok(
      order.every(index => index > 0),
      `${name}: falta un paso (${STEPS.filter((_, i) => order[i] <= 0)})`,
    );
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
      `${name}: los pasos cambiaron de orden`,
    );
  }
  // The F2 columns the INSERT writes, from the same values.
  for (const body of [route, check]) {
    assert.match(body, /"prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName"/);
    assert.match(
      body,
      /prioritySource, snapshot\.requesterTier, snapshot\.requesterJobTitle, snapshot\.requesterAreaId, snapshot\.requesterAreaName,/,
    );
    assert.match(
      body,
      /data\.operationId, data\.subject, requester\.requesterName, requester\.requesterEmail, requester\.requesterMemberId, requester\.customerCompanyId,/,
    );
  }
});
