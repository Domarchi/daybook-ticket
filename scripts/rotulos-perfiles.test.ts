// F7 (Dashboard, parte 1): la interfaz nombra los perfiles pedidos sin crear roles. Solo texto: owner, admin, agent y
// client siguen siendo los roles; companyAccess='manager' se rotula aparte. /operator no cambia.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { COMPANY_MANAGER_LABEL, memberRoleLabel, ROLE_LABELS } from '../lib/role-labels';
import { workspaceRoleLabel } from '../lib/workspace-administration-ui';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('los cuatro rótulos y el usuario gestor', () => {
  assert.deepEqual(ROLE_LABELS, {
    owner: 'Admin de empresa (propietario)',
    admin: 'Admin de empresa',
    agent: 'Agente',
    client: 'Usuario',
  });
  assert.equal(COMPANY_MANAGER_LABEL, 'Usuario gestor de su empresa cliente');
  assert.equal(memberRoleLabel({ role: 'client', companyAccess: 'manager' }), COMPANY_MANAGER_LABEL);
  assert.equal(memberRoleLabel({ role: 'client', companyAccess: 'own' }), 'Usuario');
  assert.equal(memberRoleLabel({ role: 'client' }), 'Usuario');
  // «manager» only means something for a client account: staff keep their role's label.
  for (const role of ['owner', 'admin', 'agent'] as const)
    assert.equal(memberRoleLabel({ role, companyAccess: 'manager' }), ROLE_LABELS[role]);
  // «Mis espacios» uses the same words, with its closed fallback.
  for (const role of ['owner', 'admin', 'agent', 'client'] as const)
    assert.equal(workspaceRoleLabel(role), ROLE_LABELS[role]);
  assert.equal(workspaceRoleLabel('operator'), 'No disponible');
});

test('cada pantalla que muestra el rol usa el rótulo común, y ninguna conserva el texto anterior', () => {
  assert.match(read('app/access-panel.tsx'), /import \{ COMPANY_MANAGER_LABEL, memberRoleLabel, ROLE_LABELS \} from/);
  assert.match(read('app/access-panel.tsx'), /export \{ ROLE_LABELS \};/);
  assert.match(read('app/access-panel.tsx'), /\{memberRoleLabel\(member\)\}/, 'tabla de accesos');
  assert.match(read('app/desk-parts/sidebar.tsx'), /data\.viewer \? memberRoleLabel\(data\.viewer\)/, 'riel');
  assert.match(read('app/desk-parts/account-view.tsx'), /<dd>\{memberRoleLabel\(viewer\)\}<\/dd>/, 'Configuración');
  const settings = read('app/desk-parts/settings-form.tsx');
  assert.match(settings, /\{member\.email\} · \{memberRoleLabel\(member\)\}/, 'ajustes');
  for (const file of [
    'app/access-panel.tsx',
    'app/desk-parts/sidebar.tsx',
    'app/desk-parts/account-view.tsx',
    'app/desk-parts/settings-form.tsx',
    'app/operations-settings.tsx',
    'app/workspace-administration.tsx',
    'lib/workspace-administration-ui.ts',
  ]) {
    const source = read(file);
    assert.doesNotMatch(source, /['>]\s*(Propietario|Administrador|Cliente)\s*['<]/, file);
    assert.doesNotMatch(source, /<strong>(Cliente|Administrador):<\/strong>/, file);
  }
});

test('el rol del pie del riel se lee entero: pasa a dos líneas en lugar de cortarse', () => {
  // riel.css (@daybook/design) cuts the name and the role with an ellipsis; «Admin de empresa (propietario)» and
  // «Usuario gestor de su empresa cliente» would read «Admin de empresa (…», close to the admin's label.
  const css = read('app/globals.css');
  assert.match(css, /\.sidebar \.db-rail-account__role\{white-space:normal;overflow-wrap:anywhere\}/);
});

test('la consola del operador no cambia', () => {
  const operator = read('app/operator/page.tsx');
  assert.doesNotMatch(operator, /role-labels|ROLE_LABELS|memberRoleLabel/);
  const console = read('app/workspace-administration.tsx');
  const start = console.indexOf('export function PlatformOperatorConsole(');
  assert.ok(start > 0);
  assert.doesNotMatch(console.slice(start), /role-labels|ROLE_LABELS|memberRoleLabel/);
});
