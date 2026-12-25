/**
 * F2 — la prioridad nace de la categoría INTERNA del solicitante (Baja → low, Normal → normal, Alta → high), solo al
 * crear. El cliente nunca la elige; el personal puede omitirla («Según el solicitante») o fijarla (manual). Sin base de
 * datos: la matriz de la regla, el esquema del alta, la instantánea del solicitante y la proyección por rol.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_TICKET_KEYS,
  STAFF_TICKET_KEYS,
  TICKET_RESPONSE_KEYS,
  createTicketSchema,
  patchTicketSchema,
  ticketColumnsFor,
  ticketKeysFor,
  ticketResponseFor,
} from '../lib/server';
import {
  PRIORITY_SOURCES,
  TIER_PRIORITY,
  creationPriority,
  initialPriorityFrom,
  rederivedPriority,
  requesterSnapshotOf,
  tierPriority,
} from '../lib/ticket-priority';
import { resolutionDeadline } from '../lib/ticket-sla';
import { createLegacyServicePolicySnapshot } from '../lib/sla-policy';
import type { MemberRole, TicketPriority } from '../lib/types';

const ROLES = ['client', 'agent', 'admin'] as const;
const REQUESTED = [undefined, 'low', 'high', 'urgent'] as const;
const TIERS = ['low', 'normal', 'high', null] as const;

/** The expected answer, written as the owner decided it (not computed from the code under test). */
function expected(role: (typeof ROLES)[number], requested: (typeof REQUESTED)[number], tier: (typeof TIERS)[number]) {
  if (role !== 'client' && requested) return { priority: requested, prioritySource: 'manual' };
  if (tier === 'low') return { priority: 'low', prioritySource: 'tier' };
  if (tier === 'normal') return { priority: 'normal', prioritySource: 'tier' };
  if (tier === 'high') return { priority: 'high', prioritySource: 'tier' };
  return { priority: 'normal', prioritySource: 'default' };
}

test('the matrix: role × requested priority × requester category → priority and its source', () => {
  let cases = 0;
  for (const role of ROLES)
    for (const requested of REQUESTED)
      for (const tier of TIERS) {
        assert.deepEqual(
          creationPriority(role, requested, tier),
          expected(role, requested, tier),
          `${role} asks ${requested ?? 'nothing'} for a requester ${tier ?? 'without category'}`,
        );
        cases++;
      }
  assert.equal(cases, 48);
  // The owner is staff too.
  assert.deepEqual(creationPriority('owner', 'urgent', 'low'), { priority: 'urgent', prioritySource: 'manual' });
  assert.deepEqual(creationPriority('owner', undefined, 'high'), { priority: 'high', prioritySource: 'tier' });
});

test('a category never produces «urgent», and a client never reaches it', () => {
  assert.deepEqual(TIER_PRIORITY, { low: 'low', normal: 'normal', high: 'high' });
  assert.ok(!Object.values(TIER_PRIORITY).includes('urgent' as never));
  for (const tier of TIERS)
    for (const requested of REQUESTED)
      assert.notEqual(creationPriority('client', requested, tier).priority, 'urgent', `${tier} ${requested}`);
  // Anything that is not one of the three categories (a corrupt value, «urgent», a prototype key) is no category.
  for (const tier of ['urgent', 'vip', '', 'HIGH', 'toString', '__proto__', 3, {}, undefined])
    assert.equal(tierPriority(tier), null, String(tier));
  assert.deepEqual(creationPriority('client', undefined, 'urgent'), { priority: 'normal', prioritySource: 'default' });
  // A forged priority from a staff session that is not one of the four is ignored (the schema refuses it first).
  assert.deepEqual(creationPriority('agent', 'critical' as TicketPriority, 'high'), {
    priority: 'high',
    prioritySource: 'tier',
  });
  assert.deepEqual(creationPriority('nobody' as MemberRole, 'urgent', 'high'), {
    priority: 'high',
    prioritySource: 'tier',
  });
  assert.deepEqual([...PRIORITY_SOURCES], ['default', 'tier', 'manual']);
});

test('the SLA follows the derived priority: an Alta requester gets the deadline of «high»', () => {
  const policy = createLegacyServicePolicySnapshot({ urgent: 4, high: 8, normal: 24, low: 72 });
  const start = '2026-12-21T12:00:00.000Z';
  const { priority } = creationPriority('client', 'urgent', 'high');
  assert.equal(resolutionDeadline(start, priority, policy), resolutionDeadline(start, 'high', policy));
  assert.notEqual(resolutionDeadline(start, priority, policy), resolutionDeadline(start, 'urgent', policy));
});

test('the create schema keeps an omitted priority omitted («Según el solicitante») and still refuses junk', () => {
  const base = {
    operationId: '00000000-0000-4000-8000-000000000000',
    subject: 'Sin prioridad',
    department: 'Soporte',
    body: 'Texto',
  };
  const parsed = createTicketSchema.parse(base);
  assert.equal(parsed.priority, undefined);
  assert.equal('priority' in parsed && parsed.priority !== undefined, false);
  for (const priority of ['low', 'normal', 'high', 'urgent'] as const)
    assert.equal(createTicketSchema.parse({ ...base, priority }).priority, priority);
  for (const priority of ['critical', '', null, 'tier', 1])
    assert.equal(createTicketSchema.safeParse({ ...base, priority }).success, false, String(priority));
  // The source and the snapshot are never taken from a request.
  for (const field of [
    'prioritySource',
    'requesterTier',
    'requesterJobTitle',
    'requesterAreaId',
    'requesterAreaName',
  ]) {
    assert.equal(createTicketSchema.safeParse({ ...base, [field]: 'manual' }).success, false, field);
    assert.equal(patchTicketSchema.safeParse({ [field]: 'manual' }).success, false, field);
  }
});

test('the requester snapshot: a client account copies its category, job title and area; anything else is empty', () => {
  const client = {
    role: 'client',
    userTier: 'high',
    jobTitle: '  Jefa de finanzas ',
    areaId: '22222222-2222-4222-8222-222222222222',
    areaName: 'Finanzas',
  };
  assert.deepEqual(requesterSnapshotOf(client), {
    requesterTier: 'high',
    requesterJobTitle: 'Jefa de finanzas',
    requesterAreaId: client.areaId,
    requesterAreaName: 'Finanzas',
  });
  const empty = { requesterTier: null, requesterJobTitle: null, requesterAreaId: null, requesterAreaName: null };
  assert.deepEqual(requesterSnapshotOf(null), empty);
  assert.deepEqual(requesterSnapshotOf(undefined), empty);
  // Staff are not requesters (their attributes are ignored by F1).
  assert.deepEqual(requesterSnapshotOf({ ...client, role: 'agent' }), empty);
  // A corrupt category is no category; no area means no area name.
  assert.deepEqual(requesterSnapshotOf({ ...client, userTier: 'urgent', jobTitle: '   ', areaId: null }), empty);
});

test('a change of requester re-derives only a priority that came from the category', () => {
  assert.deepEqual(rederivedPriority({ priority: 'high', prioritySource: 'tier' }, 'low'), {
    priority: 'low',
    prioritySource: 'tier',
  });
  // Removing the requester (or one without category) falls back to the default.
  assert.deepEqual(rederivedPriority({ priority: 'high', prioritySource: 'tier' }, null), {
    priority: 'normal',
    prioritySource: 'default',
  });
  for (const source of ['manual', 'default'] as const)
    assert.equal(rederivedPriority({ priority: 'urgent', prioritySource: source }, 'low'), null, source);
});

test('the initial priority is the first recorded value before any change, or the current one when none happened', () => {
  assert.equal(initialPriorityFrom('high', 'normal'), 'high');
  assert.equal(initialPriorityFrom(null, 'normal'), 'normal');
  assert.equal(initialPriorityFrom(undefined, 'urgent'), 'urgent');
  // A corrupt history never invents a priority: it falls back to the current one.
  assert.equal(initialPriorityFrom('vip', 'low'), 'low');
});

test('the projection by role: a client gets the base columns, an agent adds the source and the snapshot, admin the category', () => {
  const row: Record<string, unknown> = {
    ...Object.fromEntries(TICKET_RESPONSE_KEYS.map(key => [key, `${key}-value`])),
    ownerId: 'owner-a',
    creationKey: 'operation',
    slaPolicySnapshot: '{}',
    slaStartedAt: '2026-12-01T00:00:00.000Z',
    prioritySource: 'tier',
    requesterTier: 'high',
    requesterJobTitle: 'Jefa de finanzas',
    requesterAreaId: 'area-1',
    requesterAreaName: 'Finanzas',
  };
  // slaStartedAt: the deadline bar of the desk, which used to come only from the PATCH answer (RETURNING *).
  assert.deepEqual(
    [...STAFF_TICKET_KEYS],
    ['prioritySource', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName', 'slaStartedAt'],
  );
  assert.deepEqual([...ADMIN_TICKET_KEYS], ['requesterTier']);
  const client = ticketResponseFor(row, 'client');
  assert.deepEqual(Object.keys(client).sort(), [...TICKET_RESPONSE_KEYS].sort());
  for (const key of [...STAFF_TICKET_KEYS, ...ADMIN_TICKET_KEYS, 'ownerId', 'creationKey', 'slaPolicySnapshot'])
    assert.equal(key in client, false, `client: ${key}`);
  const agent = ticketResponseFor(row, 'agent');
  assert.deepEqual(Object.keys(agent).sort(), [...TICKET_RESPONSE_KEYS, ...STAFF_TICKET_KEYS].sort());
  assert.equal('requesterTier' in agent, false);
  for (const role of ['owner', 'admin'] as const) {
    const answer = ticketResponseFor(row, role);
    assert.deepEqual(
      Object.keys(answer).sort(),
      [...TICKET_RESPONSE_KEYS, ...STAFF_TICKET_KEYS, ...ADMIN_TICKET_KEYS].sort(),
      role,
    );
    assert.equal((answer as { requesterTier?: string }).requesterTier, 'high');
  }
  // Deny by default: an unknown role gets what a client gets.
  assert.deepEqual(ticketKeysFor('auditor' as MemberRole), TICKET_RESPONSE_KEYS);
  // The SQL list matches the keys, column by column.
  for (const role of ['client', 'agent', 'admin', 'owner'] as const)
    assert.deepEqual(
      ticketColumnsFor(role)
        .split(',')
        .map(column => column.trim().replace(/"/g, '')),
      [...ticketKeysFor(role)],
      role,
    );
});
