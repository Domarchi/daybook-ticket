import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { portalSummary } from '../lib/portal-summary';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('the portal greeting counts requirements apart from tickets, as the app does', () => {
  assert.equal(portalSummary(4, 0, [{ stage: 'requested' }]), '3 tickets en curso · 1 requerimiento · 0 solucionados');
  assert.equal(portalSummary(1, 1, null), '1 ticket en curso · 1 solucionado');
  // A delivered or cancelled requirement is no longer followed: it is not said apart.
  assert.equal(
    portalSummary(2, 3, [{ stage: 'delivered' }, { stage: 'cancelled' }]),
    '2 tickets en curso · 3 solucionados',
  );
  assert.equal(
    portalSummary(2, 0, [{ stage: 'in_progress' }, { stage: 'ready' }]),
    '0 tickets en curso · 2 requerimientos · 0 solucionados',
  );
});

test('the portal home shows «Mis tickets» before requirements and equipment, and the open ticket is in the address', async () => {
  const portal = await read('app/client-portal.tsx');
  const list = portal.indexOf('className="client-ticket-list"');
  assert.ok(list > 0);
  assert.ok(portal.indexOf('<ClientRequirementsList') > list, 'requirements come after the list');
  assert.ok(portal.indexOf('<OwnEquipmentStrip') > list, 'equipment comes after the list');
  assert.doesNotMatch(portal, /client-overview|Solo tus tickets/);
  assert.match(portal, /const selectedId = parseTicketId\(searchParams\.get\('ticket'\)\);/);
  assert.match(portal, /navigateDesk\(\{ ticketId: id \}\)/);
  // A followed requirement shows its stage in the list, with the same words as «Mis requerimientos».
  assert.match(portal, /requirementStageLabel\(requirementByTicket\.get\(ticket\.id\)!\)/);
});
