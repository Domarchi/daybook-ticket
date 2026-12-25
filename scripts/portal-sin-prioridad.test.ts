// Decisión de producto: el cliente no elige la prioridad al crear un ticket desde el portal. Desde F2 la prioridad nace
// de su categoría interna (Baja → low, Normal → normal, Alta → high), nunca de lo que traiga la petición, y el SLA se
// calcula con la prioridad que de verdad se guarda. La matriz completa está en scripts/ticket-priority-derivation.test.ts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createTicketSchema } from '../lib/server';
import { calculateTicketDueAt, createLegacyServicePolicySnapshot } from '../lib/sla-policy';
import { creationPriority, DEFAULT_TICKET_PRIORITY } from '../lib/ticket-priority';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('una cuenta de cliente crea con la prioridad de su categoría, pida lo que pida', () => {
  assert.equal(DEFAULT_TICKET_PRIORITY, 'normal');
  for (const requested of ['low', 'normal', 'high', 'urgent', undefined] as const) {
    assert.equal(creationPriority('client', requested, 'normal').priority, 'normal');
    assert.equal(creationPriority('client', requested, 'high').priority, 'high');
    assert.equal(creationPriority('client', requested, 'low').priority, 'low');
    assert.equal(creationPriority('client', requested, null).priority, 'normal');
  }
});

test('el equipo sigue pudiendo fijar la prioridad al crear, y si la omite manda la categoría', () => {
  for (const role of ['owner', 'admin', 'agent'] as const) {
    assert.deepEqual(creationPriority(role, 'urgent', 'low'), { priority: 'urgent', prioritySource: 'manual' });
    assert.deepEqual(creationPriority(role, 'low', 'high'), { priority: 'low', prioritySource: 'manual' });
    assert.deepEqual(creationPriority(role, undefined, 'high'), { priority: 'high', prioritySource: 'tier' });
    assert.deepEqual(creationPriority(role, undefined, null), { priority: 'normal', prioritySource: 'default' });
  }
});

test('el esquema del alta deja la prioridad omitida, para que el servidor la derive', () => {
  const parsed = createTicketSchema.parse({
    operationId: '00000000-0000-4000-8000-000000000000',
    subject: 'Sin prioridad',
    department: 'Soporte',
    body: 'Texto',
  });
  assert.equal(parsed.priority, undefined);
});

test('el plazo SLA de un cliente que pide «urgente» es el de su categoría, nunca el de urgente', () => {
  const policy = createLegacyServicePolicySnapshot({ urgent: 4, high: 8, normal: 24, low: 72 });
  const start = '2026-11-17T12:00:00.000Z';
  const normal = calculateTicketDueAt(start, creationPriority('client', 'urgent', 'normal').priority, policy);
  assert.equal(normal, calculateTicketDueAt(start, 'normal', policy));
  const high = calculateTicketDueAt(start, creationPriority('client', 'urgent', 'high').priority, policy);
  assert.equal(high, calculateTicketDueAt(start, 'high', policy));
  assert.notEqual(high, calculateTicketDueAt(start, 'urgent', policy));
});

test('la ruta de creación guarda y calcula el SLA con la prioridad final, no con la pedida', async () => {
  const route = await read('app/api/tickets/route.ts');
  assert.match(
    route,
    /const \{ priority, prioritySource \} = creationPriority\(fresh\.role, data\.priority, snapshot\.requesterTier\);/,
  );
  assert.match(
    route,
    /const snapshot = await lockRequesterSnapshot\(tx, access\.ownerId, requester\.requesterMemberId\);/,
  );
  assert.match(route, /const dueAt = resolutionDeadline\(now, priority, policy\);/);
  // Un valor propio del arreglo del INSERT (una línea sola), no el argumento de creationPriority.
  assert.doesNotMatch(route, /^\s*data\.priority,\s*$/m, 'la prioridad pedida no llega al INSERT');
  assert.doesNotMatch(route, /resolutionDeadline\(now, data\.priority/);
});

test('el portal ya no pide prioridad ni explica «Urgente», y Departamento sigue', async () => {
  const portal = await read('app/client-portal.tsx');
  const form = portal.slice(portal.indexOf('<form className="client-new-ticket"'), portal.indexOf('</form>'));
  assert.ok(form.length > 0);
  assert.doesNotMatch(form, /Prioridad/);
  assert.doesNotMatch(portal, /Elige «Urgente»/);
  assert.doesNotMatch(portal, /draft\.priority|priority: saved\.priority/);
  assert.match(form, />\s*Departamento\s*<select/);
  // El detalle del ticket sigue mostrando la prioridad, sin insignia de origen ni categoría (F2).
  assert.match(portal, /<dt>Prioridad<\/dt>\s*<dd>\{PRIORITY\[current\.priority\]\}<\/dd>/);
  assert.doesNotMatch(portal, /prioritySource|requesterTier|Por categoría|PriorityOrigin/);
});
