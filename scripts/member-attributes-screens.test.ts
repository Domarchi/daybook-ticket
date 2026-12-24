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
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OwnProfileAttributes } from '../app/own-profile-attributes';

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

// I-3 (revisión F1 r1): at a 1280 px desk the panel is about 983 px; a table of min-width 1040 px hid «Editar» and cut
// the edit panel. Six columns in a fixed layout, widths in percent, fit any width; a floor width (and the scroll)
// only below 1100 px; cards on a phone.
test('the directory fits a 1280 px desk: six columns in a fixed layout, «Editar» and the edit panel inside the panel', () => {
  const panel = readFileSync('app/access-panel.tsx', 'utf8'),
    css = readFileSync('app/member-attributes.css', 'utf8');
  const head = panel.slice(panel.indexOf('<table className="access-table">'), panel.indexOf('</thead>'));
  const columns = [...head.matchAll(/<th className="(access-col-[a-z-]+)"/g)].map(match => match[1]);
  assert.deepEqual(columns, [
    'access-col-person',
    'access-col-role',
    'access-col-company',
    'access-col-job',
    'access-col-status',
    'access-col-actions',
  ]);
  assert.match(head, /\{canSetTier \? 'Rol y categoría' : 'Rol'\}/);
  assert.match(head, />Cargo y área</);
  // The edit panel spans exactly the columns there are.
  assert.match(panel, new RegExp(`colSpan=\\{${columns.length}\\}`));
  assert.doesNotMatch(panel, /colSpan=\{8\}/);
  // The widths add up to the whole table; nothing forces it wider on a desk.
  const widths = columns.map(name => {
    const found = css.match(new RegExp(`\\.access-table \\.${name} \\{ width: (\\d+)%; \\}`));
    assert.ok(found, name);
    return Number(found[1]);
  });
  assert.equal(
    widths.reduce((sum, width) => sum + width, 0),
    100,
  );
  assert.match(css, /^\.access-table \{ table-layout: fixed; min-width: 0; \}$/m);
  assert.doesNotMatch(css, /min-width: 1040px/);
  // The only floor width is below 1100 px, where the focusable region (57a7087) scrolls.
  const floors = [...css.matchAll(/\.access-table \{[^}]*min-width: (\d+)px/g)];
  assert.equal(floors.length, 1);
  const tablet = css.slice(css.indexOf('@media (max-width: 1100px)'));
  assert.ok(css.includes('@media (max-width: 1100px)') && /\.access-table \{ min-width: \d+px; \}/.test(tablet));
  assert.match(panel, /className="access-table-scroll" tabIndex=\{0\} role="region"/);
  // Nothing of the edit panel is cut: its fields wrap within the cell.
  assert.match(css, /\.access-edit-fields > \* \{ min-width: 0; max-width: 100%; \}/);
  // On a phone the cards stay (admin-lists.css) and the detail row keeps its phone padding.
  assert.match(readFileSync('app/admin-lists.css', 'utf8'), /@media \(max-width: 750px\)/);
  assert.match(
    css,
    /@media \(max-width: 750px\) \{[^@]*\.access-table \.admin-detail-row > td \{ padding: 4px 16px 16px; \}/,
  );
});

test('the access panel shows Cargo, Área and Categoría, filters by them, and only an administrator edits the category', () => {
  const panel = readFileSync('app/access-panel.tsx', 'utf8');
  const editor0 = readFileSync('app/member-attributes-editor.tsx', 'utf8');
  // «Cargo y área» in two lines; the category under the role, for the administration only.
  assert.match(editor0, /<td data-label="Cargo y área">/);
  assert.match(editor0, /className="access-job"/);
  assert.match(editor0, /className="access-area"/);
  assert.match(editor0, /if \(!canSetTier \|\| member\.role !== 'client'\) return null;/);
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
  assert.match(panel, /<MemberJobAreaCell member=\{member\} areaNames=\{areaNames\} \/>/);
  for (const part of ['MemberTierBadge', 'MemberAttributeFilters', 'InviteAttributeFields', 'MemberAttributesEditor'])
    assert.match(panel, new RegExp(`<${part}[^>]*canSetTier=\\{canSetTier\\}`), part);
  const editor = readFileSync('app/member-attributes-editor.tsx', 'utf8');
  assert.match(editor, /aria-label="Filtrar personas por área"/);
  assert.match(editor, /aria-label="Filtrar personas por categoría"/);
  assert.match(editor, /\{canSetTier && \(/);
  assert.doesNotMatch(editor, /<td data-label="Categoría">/);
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

// m-6 (revisión F1 r1; SPEC L128 «Usuario: ve su cargo/área»): the portal shows the person their own job title and
// area, discreetly, under the heading of their account; never the category.
test('the portal shows the person their own job title and area under the heading of their account, never the category', () => {
  const html = (jobTitle: string | null, areaName: string | null) =>
    renderToStaticMarkup(createElement(OwnProfileAttributes, { jobTitle, areaName }));
  const both = html('Jefa de finanzas', 'Finanzas F1');
  assert.match(both, /^<section class="client-own-profile" aria-label="Mis datos"><dl>/);
  assert.match(both, /<div><dt>Cargo<\/dt><dd>Jefa de finanzas<\/dd><\/div>/);
  assert.match(both, /<div><dt>Área<\/dt><dd>Finanzas F1<\/dd><\/div>/);
  assert.doesNotMatch(both, /Categor|Baja|Normal|Alta|tier/i);
  assert.doesNotMatch(html('Jefa de finanzas', null), /Área/);
  assert.doesNotMatch(html(null, 'Finanzas F1'), /Cargo/);
  assert.equal(html(null, null), '');
  const component = readFileSync('app/own-profile-attributes.tsx', 'utf8'),
    portal = readFileSync('app/client-portal.tsx', 'utf8');
  for (const source of [component, portal]) assert.doesNotMatch(source, /userTier|USER_TIER/);
  // In «Seguridad de mi cuenta» (the account the header's name opens), from the viewer and the areas it receives.
  const security = portal.slice(portal.indexOf('Seguridad de mi cuenta'), portal.indexOf('<SecurityCenter'));
  assert.match(security, /<OwnProfileAttributes\s+jobTitle=\{data\.viewer\?\.jobTitle \?\? null\}/);
  assert.match(security, /areaName=\{ownAreaName\}/);
  assert.match(portal, /data\.areas\?\.find\(area => area\.id === data\.viewer\?\.areaId\)\?\.name \?\? null/);
});

// m-7 (revisión F1 r1): the search says what it searches, and the filters share one row on a desk.
test('the directory search names job title and area, and its filters stay on one row on a desk', () => {
  const panel = readFileSync('app/access-panel.tsx', 'utf8'),
    css = readFileSync('app/member-attributes.css', 'utf8');
  assert.match(panel, /placeholder="Buscar por nombre, correo, empresa, cargo o área"/);
  assert.doesNotMatch(panel, /placeholder="Buscar por nombre, correo o empresa"/);
  // What the placeholder promises is what filterDirectory searches (the area by its name).
  const rosa = person({ email: 'rosa@example.test', jobTitle: 'Jefa de finanzas', areaId: FINANZAS });
  const areaNames = new Map([[FINANZAS, 'Finanzas y control']]);
  for (const search of ['jefa de FINANZAS', 'control', 'rosa@'])
    assert.deepEqual(
      filterDirectory([rosa], { filter: 'all', search, companyNames: new Map(), areaNames }).map(item => item.email),
      ['rosa@example.test'],
      search,
    );
  // Desk (over 1100 px): the heading on its row and search, role, area and category on the next one, never wrapping.
  assert.ok(css.includes('@media (min-width: 1101px)'));
  const desk = css.slice(css.indexOf('@media (min-width: 1101px)'));
  assert.match(desk, /\.access-list-tools \{ flex: 1 1 100%; flex-wrap: nowrap; justify-content: flex-start; \}/);
  assert.match(desk, /\.access-list-tools \.admin-search \{ flex: 1 1 auto; max-width: none; min-width: 0; \}/);
  assert.match(desk, /\.access-list-tools > select \{ flex: 0 1 auto; min-width: 0; \}/);
  // Tablet: the search on its own row and the three filters together on the next one; phone: stacked (admin-lists).
  assert.ok(css.includes('@media (min-width: 751px) and (max-width: 1100px)'));
  const tablet = css.slice(css.indexOf('@media (min-width: 751px) and (max-width: 1100px)'));
  assert.match(tablet, /\.access-list-tools > select \{ flex: 1 1 0; min-width: 0; \}/);
});
