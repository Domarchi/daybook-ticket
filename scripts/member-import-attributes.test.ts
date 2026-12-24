/**
 * F1 — the CSV import of users accepts three optional columns: the job title (cargo), the area (área) and the
 * category (categoría: Baja, Normal o Alta). An area is matched against the workspace's active areas only; an unknown
 * or ambiguous one is a problem of that row (areas are never created by an import). Approving an access request
 * pre-fills the job title the person wrote.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  IMPORT_COLUMNS,
  checkImportRows,
  importReady,
  importTemplateCsv,
  readImportFile,
  type ImportContext,
} from '../lib/member-import-model';
import { prefilledJobTitle } from '../lib/member-attributes-model';

const AREA = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const HEADER = 'Nombre;Correo;Empresa;Celular;ID del equipo;Tipo de equipo;N° de serie;Cargo;Área;Categoría';
const PHONE = '9 1234 5678';
const row = (name: string, attributes: string) =>
  `${name};${name.toLowerCase()}@x.test;Constructora Andes;${PHONE};N-${name};Mouse;S-${name};${attributes}`;
const file = (...lines: string[]) => readImportFile([HEADER, ...lines].join('\r\n'));
const context: ImportContext = {
  companies: [{ id: 'c-andes', name: 'Constructora Andes' }],
  existingEmails: new Set(),
  equipmentByTag: new Map(),
  equipmentBySerial: new Map(),
  createMissingCompanies: false,
  areas: [{ id: AREA, name: 'Finanzas y Control' }],
};

test('the three columns are optional and found by their Spanish or internal names', () => {
  for (const key of ['jobTitle', 'area', 'userTier'] as const) {
    const column = IMPORT_COLUMNS.find(item => item.key === key);
    assert.ok(column, key);
    assert.equal(column.required, false, key);
  }
  const spanish = readImportFile(`${HEADER}\n${row('Ana', 'Contadora;Finanzas y control;Alta')}`);
  assert.deepEqual(spanish.problems, []);
  assert.deepEqual(spanish.ignoredColumns, []);
  assert.equal(spanish.rows[0].jobTitle, 'Contadora');
  assert.equal(spanish.rows[0].area, 'Finanzas y control');
  assert.equal(spanish.rows[0].userTier, 'Alta');
  const internal = readImportFile(
    `Nombre,Correo,Empresa,Celular,ID,Tipo,Serie,jobTitle,area,userTier\nAna,a@x.test,A,${PHONE},N-1,Mouse,S-1,Jefa,Finanzas,high`,
  );
  assert.deepEqual(internal.problems, []);
  assert.deepEqual(
    [internal.rows[0].jobTitle, internal.rows[0].area, internal.rows[0].userTier],
    ['Jefa', 'Finanzas', 'high'],
  );
  // Without the columns a file still reads, and everyone is Normal, without job title or area.
  const plain = checkImportRows(
    readImportFile(
      `Nombre;Correo;Empresa;Celular;ID del equipo;Tipo de equipo;N° de serie\nAna;a@x.test;Constructora Andes;${PHONE};N-1;Mouse;S-1`,
    ),
    context,
  );
  assert.equal(importReady(plain), true);
  assert.deepEqual([plain.rows[0].userTier, plain.rows[0].jobTitle, plain.rows[0].areaId], ['normal', null, null]);
});

test('a known area, a job title and a category are carried to the row; accents and case do not matter', () => {
  const preview = checkImportRows(
    file(row('Ana', ' Contadora ;finanzas  y  CONTROL;ALTA'), row('Leo', ';;baja')),
    context,
  );
  assert.equal(importReady(preview), true, JSON.stringify(preview.rows.map(item => item.problems)));
  const [ana, leo] = preview.rows;
  assert.deepEqual(
    [ana.jobTitle, ana.areaId, ana.area, ana.userTier],
    ['Contadora', AREA, 'Finanzas y Control', 'high'],
  );
  assert.deepEqual([leo.jobTitle, leo.areaId, leo.area, leo.userTier], [null, null, '', 'low']);
});

test('an unknown area (another workspace, archived or a typo) is a problem of the row; no area is created', () => {
  // The context holds only this workspace's active areas: B's area or an archived one is simply not there.
  const preview = checkImportRows(file(row('Ana', ';Ventas;'), row('Leo', ';Finanzas y Control;')), context);
  assert.equal(importReady(preview), false);
  assert.match(preview.rows[0].problems.join(' '), /El área «Ventas» no existe en este espacio/);
  assert.equal(preview.rows[0].areaId, null);
  assert.deepEqual(preview.rows[1].problems, []);
  // Two active areas that only differ in accents or case: ambiguous, the admin renames one.
  const twice = checkImportRows(file(row('Ana', ';Area;')), {
    ...context,
    areas: [
      { id: AREA, name: 'Área' },
      { id: OTHER, name: 'Area' },
    ],
  });
  assert.match(twice.rows[0].problems.join(' '), /coincide con más de un área/);
});

test('a category outside Baja, Normal or Alta and a job title over 160 characters are row problems', () => {
  const preview = checkImportRows(file(row('Ana', ';;Urgente'), row('Leo', `${'x'.repeat(161)};;`)), context);
  assert.match(preview.rows[0].problems.join(' '), /Categoría «Urgente» desconocida\. Usa: Baja, Normal o Alta\./);
  assert.match(preview.rows[1].problems.join(' '), /El cargo admite hasta 160 caracteres/);
  assert.equal(checkImportRows(file(row('Eva', `${'x'.repeat(160)};;Normal`)), context).rows[0].problems.length, 0);
});

test('the template names the three columns and still reads back as a ready row', () => {
  const template = importTemplateCsv();
  assert.match(template, /"Cargo";"Área";"Categoría"/);
  const preview = checkImportRows(readImportFile(template), context);
  assert.equal(importReady(preview), true, JSON.stringify(preview.rows[0]?.problems));
  assert.equal(preview.rows[0].userTier, 'normal');
});

test('the server reads only active areas of this workspace, locks them when it writes, and writes the columns', () => {
  const server = readFileSync('lib/member-import.ts', 'utf8');
  assert.match(server, /FROM "memberAreas" WHERE "ownerId"=\$1 AND NOT archived ORDER BY lower\(name\), id\$\{lock\}/);
  assert.match(server, /const lock = lockAreas \? ' FOR SHARE' : '';/);
  assert.match(server, /await check\(tx, fresh, input\.csv, input\.createMissingCompanies, true\)/);
  assert.match(server, /"isTest",phone,"userTier","jobTitle","areaId"\)/);
  assert.match(server, /recordMemberAttributeChanges\(tx, fresh, id, DEFAULT_MEMBER_ATTRIBUTES,/);
});

test('approving an access request pre-fills the job title the person wrote', () => {
  // What the form kept, as a job title: trimmed, empty is none, and never over the members limit.
  assert.equal(prefilledJobTitle('  Jefa de bodega '), 'Jefa de bodega');
  assert.equal(prefilledJobTitle('   '), null);
  assert.equal(prefilledJobTitle(null), null);
  assert.equal(prefilledJobTitle('x'.repeat(200))?.length, 160);
  const requests = readFileSync('lib/access-requests.ts', 'utf8');
  // Both paths that create the invitation (pullApprovedInvitations, decideAccessRequests) read it and pass it on.
  assert.equal((requests.match(/"jobTitle" FROM "accessRequests"/g) ?? []).length, 2);
  assert.equal((requests.match(/jobTitle: prefilledJobTitle\(row\.jobTitle\)/g) ?? []).length, 2);
  assert.match(requests, /"isTest",phone,"jobTitle"\)/);
});
