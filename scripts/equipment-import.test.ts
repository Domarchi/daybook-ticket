import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EQUIPMENT_IMPORT_MAX_ROWS,
  checkEquipmentRows,
  equipmentImportReady,
  equipmentProblemsCsv,
  equipmentTemplateCsv,
  readEquipmentFile,
  type EquipmentImportContext,
} from '../lib/equipment-import-model';
import { WORKSPACE_ROUTE_REGISTRY } from '../lib/workspace-route-registry';

const HEADER = 'Empresa;ID del equipo;Tipo de equipo;N° de serie;Marca y modelo;Asignado a (correo)';
const file = (...lines: string[]) => readEquipmentFile([HEADER, ...lines].join('\r\n'));
type Person = { id: string; name: string; role: string; status: string; companyId: string | null };
const rosa: Person = { id: 'm-rosa', name: 'Rosa Pérez', role: 'client', status: 'active', companyId: 'c-andes' };
const context = (extra: Partial<EquipmentImportContext> = {}): EquipmentImportContext => ({
  companies: [
    { id: 'c-andes', name: 'Constructora Andes' },
    { id: 'c-sur', name: 'Transportes Sur' },
  ],
  equipmentByTag: new Map(),
  equipmentBySerial: new Map(),
  people: new Map([['rosa.perez@empresa.cl', rosa]]),
  createMissingCompanies: false,
  ...extra,
});

test('the template is read back without problems, and columns are found by name in any order', () => {
  const template = readEquipmentFile(equipmentTemplateCsv());
  assert.deepEqual(template.problems, []);
  assert.equal(template.rows.length, 2);
  const preview = checkEquipmentRows(template, context());
  assert.ok(equipmentImportReady(preview), JSON.stringify(preview.rows.map(row => row.problems)));
  assert.equal(preview.summary.newEquipment, 2);
  assert.equal(preview.summary.assigned, 1);

  const loose = readEquipmentFile('Serie,Tipo,CLIENTE,Código,Ubicación\n5cg1,monitor,Transportes Sur,mon-7,Bodega');
  assert.deepEqual(loose.problems, []);
  assert.deepEqual(loose.ignoredColumns, ['Ubicación']);
  assert.deepEqual(loose.rows[0], {
    line: 2,
    company: 'Transportes Sur',
    assetTag: 'mon-7',
    kind: 'monitor',
    serial: '5cg1',
    model: '',
    assignee: '',
  });
});

test('missing columns, an empty file and too many rows stop the file before any row is checked', () => {
  assert.match(readEquipmentFile('Empresa;Tipo\nAndes;Monitor').problems.join(' '), /«ID del equipo», «N° de serie»/);
  assert.deepEqual(readEquipmentFile('').problems, ['El archivo está vacío.']);
  assert.match(file().problems.join(' '), /solo el encabezado/);
  const many = Array.from(
    { length: EQUIPMENT_IMPORT_MAX_ROWS + 1 },
    (_, i) => `Constructora Andes;NB-${i};Monitor;S${i};;`,
  );
  assert.match(file(...many).problems.join(' '), /hasta 500 por vez/);
});

test('each row is normalized and checked: kind, ID, serial, duplicates in the file', () => {
  const preview = checkEquipmentRows(
    file(
      'constructora andes; nb-1 ;Computador; 5cg 1 ;HP 440;',
      'Constructora Andes;NB-1;Monitor;S2;;',
      'Constructora Andes;NB-3;Tostadora;5CG 1;;',
      'Constructora Andes;;Monitor;;;',
    ),
    context(),
  );
  const [first, second, third, fourth] = preview.rows;
  assert.deepEqual(first.problems, []);
  assert.equal(first.company, 'Constructora Andes');
  assert.equal(first.companyId, 'c-andes');
  assert.equal(first.assetTag, 'NB-1');
  assert.equal(first.serial, '5CG 1');
  assert.match(second.problems.join(' '), /El ID NB-1 se repite en la línea 2/);
  assert.match(third.problems.join(' '), /Tipo «Tostadora» desconocido/);
  assert.match(third.problems.join(' '), /La serie 5CG 1 se repite en la línea 2/);
  assert.ok(fourth.problems.length >= 2);
  assert.equal(equipmentImportReady(preview), false);
  assert.equal(preview.summary.withProblems, 3);
  const problems = equipmentProblemsCsv(preview);
  assert.match(problems, /Tostadora/);
  assert.doesNotMatch(problems, /HP 440/, 'rows without problems are not in the problems file');
});

test('companies must exist unless the admin asks to create them, once per name', () => {
  const rows = ['Minera Norte;NB-1;Monitor;S1;;', 'MINERA NORTE;NB-2;Monitor;S2;;'];
  const blocked = checkEquipmentRows(file(...rows), context());
  assert.match(blocked.rows[0].problems.join(' '), /La empresa «Minera Norte» no existe/);
  const created = checkEquipmentRows(file(...rows), context({ createMissingCompanies: true }));
  assert.ok(equipmentImportReady(created));
  assert.deepEqual(created.summary.newCompanies, ['Minera Norte']);
  assert.equal(created.rows[1].company, 'Minera Norte');
  assert.equal(created.rows[1].companyId, null);
});

test('the user must be a client with access of the same company', () => {
  const others = new Map<string, Person>([
    ['rosa.perez@empresa.cl', rosa],
    ['agente@daybook.test', { id: 'm-ag', name: 'Ana Agente', role: 'agent', status: 'active', companyId: null }],
    ['ex@empresa.cl', { ...rosa, id: 'm-ex', name: 'Ex Cliente', status: 'revoked' }],
  ]);
  const preview = checkEquipmentRows(
    file(
      'Constructora Andes;NB-1;Computador;S1;;ROSA.PEREZ@empresa.cl',
      'Transportes Sur;NB-2;Computador;S2;;rosa.perez@empresa.cl',
      'Constructora Andes;NB-3;Computador;S3;;agente@daybook.test',
      'Constructora Andes;NB-4;Computador;S4;;ex@empresa.cl',
      'Constructora Andes;NB-5;Computador;S5;;nadie@empresa.cl',
    ),
    context({ people: others }),
  );
  const [ok, otherCompany, agent, revoked, unknown] = preview.rows;
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.assigneeId, 'm-rosa');
  assert.match(ok.notes.join(' '), /Se asigna a Rosa Pérez/);
  assert.match(otherCompany.problems.join(' '), /pertenece a otra empresa/);
  assert.match(agent.problems.join(' '), /solo se asignan equipos a clientes/);
  assert.match(revoked.problems.join(' '), /solo se asignan equipos a clientes/);
  assert.match(unknown.problems.join(' '), /no tiene cuenta en el espacio/);
});

test('equipment already in the inventory: same data is left as it is, anything else is a problem', () => {
  const equipmentByTag = new Map([
    ['NB-1', { id: 'a1', companyId: 'c-andes', archived: false, assignedName: 'Rosa Pérez', serial: 'S1' }],
    ['NB-2', { id: 'a2', companyId: 'c-andes', archived: false, assignedName: null, serial: 'S2' }],
    ['NB-3', { id: 'a3', companyId: 'c-sur', archived: false, assignedName: null, serial: 'S3' }],
    ['NB-4', { id: 'a4', companyId: 'c-andes', archived: true, assignedName: null, serial: 'S4' }],
  ]);
  const equipmentBySerial = new Map([['S9', { id: 'a9', assetTag: 'MON-9', archived: false }]]);
  const preview = checkEquipmentRows(
    file(
      'Constructora Andes;NB-1;Computador;s1;;',
      'Constructora Andes;NB-2;Computador;OTRA;;',
      'Constructora Andes;NB-3;Computador;S3;;',
      'Constructora Andes;NB-4;Computador;S4;;',
      'Constructora Andes;NB-5;Computador;S9;;',
    ),
    context({ equipmentByTag, equipmentBySerial }),
  );
  const [same, serial, company, archived, taken] = preview.rows;
  assert.deepEqual(same.problems, []);
  assert.equal(same.action, 'existing');
  assert.match(serial.problems.join(' '), /tiene registrada la serie S2/);
  assert.match(company.problems.join(' '), /pertenece a otra empresa/);
  assert.match(archived.problems.join(' '), /dado de baja/);
  assert.match(taken.problems.join(' '), /ya está registrada en el equipo MON-9/);

  const onlyExisting = checkEquipmentRows(file('Constructora Andes;NB-1;Computador;S1;;'), context({ equipmentByTag }));
  assert.ok(equipmentImportReady(onlyExisting));
  assert.equal(onlyExisting.summary.newEquipment, 0);
  assert.equal(onlyExisting.summary.existing, 1);
});

test('the import route is registered for the workspace URL', () => {
  const route = WORKSPACE_ROUTE_REGISTRY.find(item => item.pattern.test('equipment/import'));
  assert.ok(route);
  assert.equal(route.names.length, 0, 'not caught by equipment/[id]');
  assert.equal(typeof (route.handlers as { POST?: unknown }).POST, 'function');
});
