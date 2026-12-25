/**
 * F2 — pantallas. El formulario del personal parte en «Según el solicitante» (no envía prioridad) con una pista de la
 * prioridad resultante que nombra la categoría solo a owner y admin. La vista del ticket muestra, junto al selector, la
 * insignia «Por categoría» / «Manual» sin cambiar el nombre accesible del selector. El portal del cliente no cambia.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PRIORITY_SOURCE_LABELS, creationPriorityHint } from '../lib/ticket-priority';
import { applyOverlay, beginChange, settleChange } from '../lib/ticket-overlay';
import type { Ticket } from '../lib/types';

test('the hint of «Según el solicitante»: the resulting priority, the category only for owner and admin', () => {
  for (const viewerRole of ['owner', 'admin'] as const) {
    assert.equal(
      creationPriorityHint({ viewerRole, requester: { userTier: 'high' } }),
      'Nacerá con prioridad Alta, por la categoría Alta del solicitante.',
    );
    assert.equal(
      creationPriorityHint({ viewerRole, requester: { userTier: 'low' } }),
      'Nacerá con prioridad Baja, por la categoría Baja del solicitante.',
    );
  }
  // An agent never reads the category, not even through the hint (their member list does not carry it either).
  for (const userTier of ['low', 'normal', 'high', undefined])
    assert.equal(
      creationPriorityHint({ viewerRole: 'agent', requester: { userTier } }),
      'Se calcula con la categoría del solicitante al crear el ticket.',
    );
  for (const viewerRole of ['owner', 'admin', 'agent'] as const)
    assert.equal(
      creationPriorityHint({ viewerRole, requester: null }),
      'Sin cuenta vinculada: nacerá con prioridad Normal.',
    );
  // A priority picked by hand says so, for every role, without the category.
  for (const viewerRole of ['owner', 'admin', 'agent'] as const)
    assert.equal(
      creationPriorityHint({ viewerRole, requester: { userTier: 'high' }, chosen: 'low' }),
      'Elegida a mano: nacerá con prioridad Baja, marcada como «Manual».',
    );
  assert.equal(
    creationPriorityHint({ viewerRole: 'admin', requester: { userTier: 'high' }, chosen: '' }),
    'Nacerá con prioridad Alta, por la categoría Alta del solicitante.',
  );
  // An admin whose list somehow lacks the category gets the neutral hint, never a guess.
  assert.equal(
    creationPriorityHint({ viewerRole: 'admin', requester: { userTier: undefined } }),
    'Se calcula con la categoría del solicitante al crear el ticket.',
  );
  // A publicMember row (the agent's list, no "userTier" key) is accepted as is.
  const agentRow = { id: 'm-1', name: 'Ana', email: 'ana@example.test', role: 'client' };
  for (const viewerRole of ['owner', 'admin', 'agent'] as const)
    assert.equal(
      creationPriorityHint({ viewerRole, requester: agentRow }),
      'Se calcula con la categoría del solicitante al crear el ticket.',
    );
  assert.deepEqual(PRIORITY_SOURCE_LABELS, { tier: 'Por categoría', manual: 'Manual', default: null });
});

test('the staff form starts on «Según el solicitante» and does not send a priority unless one is chosen', () => {
  const form = readFileSync('app/desk-parts/ticket-form.tsx', 'utf8');
  assert.match(form, /<select\s+name="priority"\s+defaultValue=\{initialDraft\.priority \?\? ''\}/);
  assert.match(form, /<option value="">Según el solicitante<\/option>/);
  assert.match(form, /if \(!body\.priority\) delete body\.priority;/);
  assert.match(
    form,
    /creationPriorityHint\(\{ viewerRole: viewer\.role, requester: requester \?\? null, chosen: priorityChoice \}\)/,
  );
  assert.match(form, /onChange=\{event => setPriorityChoice\(event\.target\.value\)\}/);
  // The hint is announced and tied to the select.
  assert.match(form, /aria-describedby="new-ticket-priority-hint"/);
  assert.match(form, /<p id="new-ticket-priority-hint" className="field-hint" role="status">/);
  // The form never shows the raw category itself.
  assert.doesNotMatch(form, /USER_TIER_LABELS|userTier\]/);
});

test('the ticket view shows the origin badge next to the selector, outside its label', () => {
  const view = readFileSync('app/desk-parts/ticket-view.tsx', 'utf8');
  const field = view.slice(
    view.indexOf('<div className="priority-field">'),
    view.indexOf('</div>', view.indexOf('<div className="priority-field">')),
  );
  assert.ok(field.length > 0, 'priority-field');
  // The select keeps the accessible name «Prioridad» (e2e: getByRole('combobox', { name: 'Prioridad', exact: true })).
  assert.match(field, /<label>\s*Prioridad\s*<select/);
  assert.match(field, /aria-describedby=\{origin \? `priority-origin-\$\{current\.id\}` : undefined\}/);
  assert.match(
    field,
    /<\/label>\s*\{origin && \(\s*<span\s+id=\{`priority-origin-\$\{current\.id\}`\}\s+className="priority-origin"\s+data-source=\{current\.prioritySource\}\s*>/,
  );
  assert.match(
    view,
    /const origin = current\.prioritySource \? PRIORITY_SOURCE_LABELS\[current\.prioritySource\] : null;/,
  );
  const css = readFileSync('app/adentro.css', 'utf8');
  assert.match(css, /\.priority-origin \{/);
  assert.match(css, /\.priority-origin\[data-source='tier'\] \{/);
  // Only design tokens (light, dark and system come from @daybook/design).
  const block = css.slice(css.indexOf('.priority-field'), css.indexOf('/* ---- fin F2 ---- */'));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
});

test('the answer to a priority change brings «Manual» to the screen at once (optimistic overlay)', () => {
  const base = {
    id: 7,
    version: 3,
    subject: 'Impresora',
    priority: 'high',
    prioritySource: 'tier',
    requesterAreaName: 'Finanzas',
  } as unknown as Ticket;
  const confirmed = { ...base, version: 4, priority: 'normal', prioritySource: 'manual' } as unknown as Ticket;
  const shown = applyOverlay(
    base,
    settleChange(beginChange(undefined, { priority: 'normal' }, 1), ['priority'], 1, confirmed),
  );
  assert.equal(shown.priority, 'normal');
  assert.equal(shown.prioritySource, 'manual');
  // An answer without a key (an agent never gets the category) leaves what the screen had.
  assert.equal('requesterTier' in shown, false);
  assert.equal(shown.requesterAreaName, 'Finanzas');
});

test('the history names the priority change, and the client portal shows neither badge nor category', () => {
  // The event (lib/ticket-mutations.ts) is shown with its actor and «Alta → Normal»; the activity is team only.
  const tools = readFileSync('app/team-tools.tsx', 'utf8');
  assert.match(tools, /priority: 'Prioridad actualizada',/);
  assert.match(tools, /low: 'Baja',\s*normal: 'Normal',\s*high: 'Alta',/);
  assert.match(
    readFileSync('app/api/tickets/[id]/events/route.ts', 'utf8'),
    /requireStaff\(await requireAccess\(request\)\)/,
  );
  const portal = readFileSync('app/client-portal.tsx', 'utf8');
  assert.doesNotMatch(
    portal,
    /prioritySource|requesterTier|requesterJobTitle|requesterAreaName|priority-origin|Por categoría/,
  );
});

test('m-2 and I-4: the F2 e2e creates from the form as owner and agent, and takes its captures after the steps they show', () => {
  const spec = readFileSync('e2e/tests/desk.spec.ts', 'utf8');
  const start = spec.indexOf("test('F2: ");
  assert.ok(start > 0, 'the F2 e2e');
  const body = spec.slice(start, spec.indexOf("test.describe('dark mode'", start));
  const at = (text: string) => {
    const index = body.indexOf(text);
    assert.ok(index > 0, `the F2 e2e lacks: ${text}`);
    return index;
  };
  // The forms of the owner and the agent, each with its hint, captured before each one submits (I-4).
  const ownerHint = at("'Nacerá con prioridad Alta, por la categoría Alta del solicitante.'");
  const ownerShot = at("'nuevo-ticket-pista-propietaria.png'");
  const ownerSubmit = at('const ownerAnswered = page.waitForResponse(isTicketPost);');
  const agentHint = at("'Se calcula con la categoría del solicitante al crear el ticket.'");
  const agentShot = at("'nuevo-ticket-pista-agente.png'");
  const agentSubmit = at('const agentAnswered = agent.waitForResponse(isTicketPost);');
  assert.ok(ownerHint < ownerShot && ownerShot < ownerSubmit && ownerSubmit < agentHint);
  assert.ok(agentHint < agentShot && agentShot < agentSubmit);
  // The agent's 201 is walked at every depth for requesterTier; the owner's carries it.
  assert.ok(at("expect(agentKeys).not.toContain('requesterTier');") > agentSubmit);
  assert.match(body.slice(ownerSubmit, agentHint), /requesterTier: 'high'/);
  // The history after the lowering; «Prioridad bajada» after the lowered ticket is solved, and it reads 1.
  const lowering = at("await priority.selectOption({ label: 'Normal' });");
  const history = at("'historial-prioridad-actualizada.png'");
  const solved = at("getByRole('button', { name: 'Marcar solucionado' }).click();");
  const metrics = at("'metricas-prioridad-bajada.png'");
  assert.ok(lowering < history && history < solved && solved < metrics);
  assert.ok(at("locator('td').nth(5)).toHaveText('1');") < metrics);
});
