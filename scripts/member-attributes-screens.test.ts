/**
 * F1 — the screens of the category, job title and area: «Directorio de accesos» shows and filters them, the invite
 * form sets them, «Ajustes del espacio › General» manages the area catalog, and only an administrator edits the
 * category. Light, dark, desktop and phone (the e2e in e2e/tests/desk.spec.ts takes the captures).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { filterDirectory } from '../lib/access-directory';
import { INVITE_DRAFT_FIELDS, decodeInviteDraft, encodeInviteDraft } from '../lib/verification-resume';
import type { StaffMember } from '../lib/types';
import { canSetUserTier, inviteAttributeBody } from '../lib/member-attributes-model';

const FINANZAS = '11111111-1111-4111-8111-111111111111',
  BODEGA = '22222222-2222-4222-8222-222222222222';
const person = (fields: Partial<StaffMember>): StaffMember =>
  ({
    id: fields.email ?? 'x',
    name: 'Sin nombre',
    email: 'x@example.test',
    role: 'client',
    status: 'active',
    customerCompanyId: null,
    companyAccess: 'own',
    phone: null,
    jobTitle: null,
    areaId: null,
    userTier: 'normal',
    ...fields,
  }) as StaffMember;
const people = [
  person({
    name: 'María López',
    email: 'maria@x.test',
    jobTitle: 'Jefa de finanzas',
    areaId: FINANZAS,
    userTier: 'high',
  }),
  person({ name: 'Pedro Soto', email: 'pedro@x.test', jobTitle: 'Bodeguero', areaId: BODEGA, userTier: 'low' }),
  person({ name: 'Jorge Paz', email: 'jorge@x.test' }),
  person({ name: 'Carla Ruiz', email: 'carla@x.test', role: 'agent' }),
];
const areaNames = new Map([
  [FINANZAS, 'Finanzas'],
  [BODEGA, 'Bodega central'],
]);
const names = (options: { area?: string; tier?: string; search?: string; filter?: string }) =>
  filterDirectory(people, {
    filter: options.filter ?? 'all',
    search: options.search ?? '',
    companyNames: new Map(),
    areaNames,
    area: options.area,
    tier: options.tier,
  }).map(member => member.name);

test('the directory filters by area and by category, and the team is never in an area', () => {
  assert.deepEqual(names({}), ['María López', 'Pedro Soto', 'Jorge Paz', 'Carla Ruiz']);
  assert.deepEqual(names({ area: 'all' }), ['María López', 'Pedro Soto', 'Jorge Paz', 'Carla Ruiz']);
  assert.deepEqual(names({ area: FINANZAS }), ['María López']);
  // «Sin área» is about user accounts: the team has no area by definition and is not listed there.
  assert.deepEqual(names({ area: 'none' }), ['Jorge Paz']);
  assert.deepEqual(names({ tier: 'high' }), ['María López']);
  assert.deepEqual(names({ tier: 'normal' }), ['Jorge Paz']);
  assert.deepEqual(names({ tier: 'low', area: FINANZAS }), []);
  assert.deepEqual(names({ filter: 'staff', area: FINANZAS }), []);
});

test('the directory search also finds the job title and the area name, ignoring accents and capitals', () => {
  assert.deepEqual(names({ search: 'JEFA' }), ['María López']);
  assert.deepEqual(names({ search: 'bodega central' }), ['Pedro Soto']);
  assert.deepEqual(names({ search: 'finanzas' }), ['María López']);
});

test('the invite draft keeps the three new fields across an identity check', () => {
  for (const field of ['jobTitle', 'areaId', 'userTier'] as const)
    assert.ok(INVITE_DRAFT_FIELDS.includes(field), field);
  const now = Date.now();
  const raw = encodeInviteDraft({ name: 'Ana', jobTitle: 'Contadora', areaId: FINANZAS, userTier: 'high' }, now);
  assert.deepEqual(decodeInviteDraft(raw, now), {
    name: 'Ana',
    jobTitle: 'Contadora',
    areaId: FINANZAS,
    userTier: 'high',
  });
});

test('the access panel shows Cargo, Área and Categoría, filters by them, and only an administrator edits the category', () => {
  const panel = readFileSync('app/access-panel.tsx', 'utf8');
  for (const header of ['<th>Cargo</th>', '<th>Área</th>', '<th>Categoría</th>'])
    assert.ok(panel.includes(header), header);
  assert.match(panel, /colSpan=\{8\}/);
  // The category: shown and set only when the viewer administers the workspace.
  assert.match(panel, /const canSetTier = canSetUserTier\(data\.viewer\?\.role\);/);
  assert.deepEqual(['owner', 'admin', 'agent', 'client', undefined].map(canSetUserTier), [
    true,
    true,
    false,
    false,
    false,
  ]);
  // The cells, the filters and the invite fields live in app/member-attributes-editor.tsx, all given canSetTier.
  for (const part of [
    'MemberAttributeCells',
    'MemberAttributeFilters',
    'InviteAttributeFields',
    'MemberAttributesEditor',
  ])
    assert.match(panel, new RegExp(`<${part}[^>]*canSetTier=\\{canSetTier\\}`), part);
  const editor = readFileSync('app/member-attributes-editor.tsx', 'utf8');
  assert.match(editor, /aria-label="Filtrar personas por área"/);
  assert.match(editor, /aria-label="Filtrar personas por categoría"/);
  assert.match(editor, /\{canSetTier && \(/);
  assert.match(editor, /\{canSetTier && <th|\{canSetTier && \(\s*<td data-label="Categoría">/);
  assert.match(editor, /clientRequest\(`\/api\/members\/\$\{member\.id\}`, 'PATCH', changes\)/);
  // An archived area stays visible for the person already in it, and cannot be chosen for anybody new.
  assert.match(editor, /area\.archived && area\.id !== member\.areaId/);
  // The invite form sends the three fields for a user account only, the category for the administration only.
  assert.match(panel, /\.\.\.inviteAttributeBody\(form, canSetTier\),/);
  const form = new FormData();
  form.set('jobTitle', 'Contadora');
  form.set('areaId', FINANZAS);
  form.set('userTier', 'high');
  assert.deepEqual(inviteAttributeBody(form, true), { jobTitle: 'Contadora', areaId: FINANZAS, userTier: 'high' });
  assert.deepEqual(inviteAttributeBody(form, false), { jobTitle: 'Contadora', areaId: FINANZAS });
  assert.deepEqual(inviteAttributeBody(new FormData(), true), { jobTitle: '', areaId: '', userTier: 'normal' });
});

test('Ajustes del espacio › General has its own block to manage the areas', () => {
  const view = readFileSync('app/desk-parts/settings-view.tsx', 'utf8');
  assert.match(view, /<MemberAreasPanel areas=\{data\.areas \?\? \[\]\} busy=\{busy\} run=\{run\} \/>/);
  const areas = readFileSync('app/member-areas-panel.tsx', 'utf8');
  assert.match(areas, /aria-labelledby="member-areas-title"/);
  assert.match(areas, /request\('\/api\/areas', 'POST', \{ name \}\)/);
  assert.match(areas, /request\(`\/api\/areas\/\$\{area\.id\}`, 'PATCH', \{ expectedVersion: area\.version \?\? 0, /);
  assert.doesNotMatch(areas, /'DELETE'/);
  assert.match(areas, /MAX_AREAS/);
});

test('the new blocks state their own dark values, like the rest of the access sheet', () => {
  const css = readFileSync('app/member-attributes.css', 'utf8');
  for (const selector of ['.member-areas-panel', '.member-attributes-editor', '.access-tier'])
    assert.ok(css.includes(selector), selector);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /:root\[data-theme="dark"\] \.member-attributes-editor input/);
  assert.match(css, /@media \(max-width: 750px\)/);
});
