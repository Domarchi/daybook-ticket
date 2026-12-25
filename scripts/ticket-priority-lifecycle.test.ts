/**
 * F2 (migración 0024): ciclo de vida de las columnas nuevas, sin base de datos. El esquema las declara; una copia
 * anterior a 0024 (y una posterior a 0023) se restaura; la exportación del negocio las incluye y el borrado de una
 * persona anonimiza la instantánea completa de sus tickets y la copia que guardaba operations (F2 r2, I-2).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
    'client-urgent-in-the-post-changes-nothing',
    'staff-omits-or-chooses',
    'isolation-at-creation',
    'client-patch-is-403',
    'agent-lowers-it',
    'category-change-touches-no-ticket',
    'resolve-after-lowering-keeps-high-normal',
    'requester-change-rederives-only-tier',
    'isolation-between-a-and-b',
  ])
    assert.match(priority, new RegExp(`check\\('${name}'`), name);
  // The creation chain is the route's, in its order, with its library functions.
  const chain = priority.slice(priority.indexOf('async function createLikeTheRoute'));
  const order = [
    'acquireTicketWorkLock(',
    'lockAccess(',
    'getSettingsInTransaction(',
    'getEffectiveServicePolicy(',
    'lockRequesterSnapshot(',
    'creationPriority(',
    'resolutionDeadline(',
  ].map(call => chain.indexOf(call));
  assert.ok(
    order.every(index => index > 0),
    'createLikeTheRoute llama todas las funciones de la ruta',
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  const route = readFileSync('app/api/tickets/route.ts', 'utf8');
  // F2 r2 (m-7): the requester is read once (lockTicketRequester), before the company's policy it decides.
  const routeOrder = [
    'getSettingsInTransaction(',
    'lockTicketRequester(',
    'getEffectiveServicePolicy(',
    'creationPriority(',
    'resolutionDeadline(',
  ].map(call => route.indexOf(call));
  assert.ok(
    routeOrder.every(index => index > 0),
    'la ruta llama todas las funciones de la cadena',
  );
  assert.deepEqual(
    routeOrder,
    [...routeOrder].sort((a, b) => a - b),
  );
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
