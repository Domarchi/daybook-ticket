import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { filterDirectory } from '../lib/access-directory';
import { departmentBars } from '../lib/department-bars';
import type { Member } from '../lib/types';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const person = (fields: Partial<Member>): Member =>
  ({
    id: fields.email ?? 'x',
    name: 'Sin nombre',
    email: 'x@example.test',
    role: 'client',
    status: 'active',
    customerCompanyId: null,
    companyAccess: 'own',
    phone: null,
    ...fields,
  }) as Member;

test('the directory search finds people by name, email, phone or company, ignoring accents and capitals', () => {
  const people = [
    person({ name: 'María López', email: 'maria@andes.test', customerCompanyId: 'c1', phone: '+56 9 1111 2222' }),
    person({ name: 'Pedro Soto', email: 'pedro@sur.test', customerCompanyId: 'c2' }),
    person({ name: 'Carla Ruiz', email: 'carla@daybook.test', role: 'agent' }),
    person({ name: 'Jorge Paz', email: 'jorge@andes.test', status: 'invited', customerCompanyId: 'c1' }),
  ];
  const companyNames = new Map([
    ['c1', 'Constructora Andes'],
    ['c2', 'Transportes del Sur'],
  ]);
  const names = (filter: string, search: string) =>
    filterDirectory(people, { filter, search, companyNames }).map(member => member.name);
  assert.deepEqual(names('all', ''), ['María López', 'Pedro Soto', 'Carla Ruiz', 'Jorge Paz']);
  assert.deepEqual(names('all', 'MARIA'), ['María López']);
  assert.deepEqual(names('all', 'andes'), ['María López', 'Jorge Paz']);
  assert.deepEqual(names('all', 'transportes'), ['Pedro Soto']);
  assert.deepEqual(names('all', '1111'), ['María López']);
  assert.deepEqual(names('staff', ''), ['Carla Ruiz']);
  assert.deepEqual(names('invited', 'andes'), ['Jorge Paz']);
  assert.deepEqual(names('client', 'carla'), []);
});

test('the department chart leaves out departments without tickets and puts the busiest first', () => {
  assert.deepEqual(
    departmentBars([
      { department: 'Ventas', total: 0 },
      { department: 'Soporte técnico', total: 3 },
      { department: 'Facturación', total: 0 },
      { department: 'Redes', total: 5 },
    ]),
    [
      { department: 'Redes', total: 5 },
      { department: 'Soporte técnico', total: 3 },
    ],
  );
  assert.deepEqual(departmentBars(undefined), []);
});

test('the access directory only reads until «Editar»: no role or company selector in the list', async () => {
  const panel = await read('app/access-panel.tsx');
  const directory = panel.slice(panel.indexOf('Directorio de accesos'));
  const mainRow = directory.slice(directory.indexOf('<tbody key={member.id}'), directory.indexOf('{open && ('));
  assert.doesNotMatch(mainRow, /<select|MemberCompanyEditor|Revocar acceso/);
  assert.match(directory, /'Editar'/);
  assert.match(directory, /aria-label=\{`Editar a \$\{member\.name\}`\}/);
  assert.match(directory, /<span className="sr-only">Buscar persona<\/span>/);
  // The team's company no longer says a fixed brand.
  assert.doesNotMatch(panel, /Equipo Daybook/);
});

test('contacts show company, mobile and equipment, and can be searched', async () => {
  const [view, search] = await Promise.all([read('app/ticket-pagination.tsx'), read('lib/ticket-search.ts')]);
  assert.match(view, /<th>Empresa<\/th>[\s\S]*<th>Celular<\/th>[\s\S]*<th>Equipos<\/th>/);
  assert.match(view, /Buscar contacto/);
  assert.doesNotMatch(view, /contact-card/);
  // The search is literal and also looks at the company of the person's membership, inside the same workspace.
  assert.match(search, /literalSearchPattern\(text\)/);
  assert.match(search, /sm\."ownerId"=t\."ownerId"/);
  assert.match(search, /WHERE m\."ownerId"=\$1 AND m\.role='client'/);
});

test('equipment is a compact table and is changed from its own row', async () => {
  const panel = await read('app/equipment-panel.tsx');
  assert.match(panel, /<table className="admin-table equipment-table">/);
  const row = panel.slice(panel.indexOf('function EquipmentRow('), panel.indexOf('/** What happened'));
  const firstLine = row.slice(row.indexOf('<tr>'), row.indexOf('{open && ('));
  assert.doesNotMatch(firstLine, /<select/);
  assert.match(firstLine, /Gestionar/);
  // «Registrar equipo» and «Importar planilla» stay together.
  const actions = panel.slice(
    panel.indexOf('className="equipment-actions"'),
    panel.indexOf('className="equipment-filters"'),
  );
  assert.match(actions, /Registrar equipo/);
  assert.match(actions, /Importar planilla/);
});

test('switched-off or empty tools fold away instead of looking broken', async () => {
  const [requests, knowledge] = await Promise.all([read('app/access-requests-panel.tsx'), read('app/knowledge.tsx')]);
  assert.match(requests, /intake\.mode === 'off' && !intake\.connected && !requests\.length && !unfolded/);
  assert.match(knowledge, /hideWhenEmpty \? null :/);
});
