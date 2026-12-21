/**
 * F0 — Red de aislamiento entre workspaces. Sin base de datos: recorre todas las `app/api/**\/route.ts`,
 * las contrasta con el manifiesto versionado y con `lib/workspace-route-registry.ts`, y exige que cada
 * ruta por workspace nombre un caso real de `scripts/check-tenant-isolation-database.mjs`.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import {
  ISOLATION_DATABASE_CHECK,
  PENDING_ISOLATION_TESTS,
  ROUTE_INDEPENDENT_CASES,
  TENANT_ISOLATION_MANIFEST,
  declaredIsolationCases,
  registeredWorkspaceRoutes,
  tenantIsolationProblems,
} from './tenant-isolation-manifest';
import { DATABASE_CHECKS } from './database-check-target.mjs';

const root = join(import.meta.dirname, '..');
const apiRoot = join(root, 'app', 'api');

function routeKeys(directory: string): string[] {
  const keys: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) keys.push(...routeKeys(path));
    else if (entry.name === 'route.ts') keys.push(relative(apiRoot, directory).split(sep).join('/'));
  }
  return keys.sort();
}

const routes = routeKeys(apiRoot);
const registrySource = readFileSync(join(root, 'lib', 'workspace-route-registry.ts'), 'utf8');
const databaseSource = readFileSync(join(root, 'scripts', ISOLATION_DATABASE_CHECK), 'utf8');
const real = () => ({
  routes,
  registry: registeredWorkspaceRoutes(registrySource),
  manifest: TENANT_ISOLATION_MANIFEST,
  cases: declaredIsolationCases(databaseSource),
});

test('every API route is classified, registry and manifest agree, and every case exists', () => {
  assert.ok(routes.length >= 100, `Se esperaban las rutas reales de app/api; hay ${routes.length}.`);
  assert.deepEqual(tenantIsolationProblems(real()), []);
});

test('the registry parser sees every reviewed import and its dispatch pattern', () => {
  const registry = registeredWorkspaceRoutes(registrySource);
  const imports = [...registrySource.matchAll(/from '@\/app\/api\/(.+)\/route'/g)].map(match => match[1]);
  assert.equal(registry.size, imports.length);
  assert.ok(registry.has('tickets/[id]/messages'));
  assert.ok(!registry.has('backups'), 'Los respaldos de plataforma no se despachan por workspace.');
});

test('the database check is wired into CI and declares route-independent cases too', () => {
  assert.ok(DATABASE_CHECKS.includes(ISOLATION_DATABASE_CHECK));
  const cases = declaredIsolationCases(databaseSource);
  for (const name of ROUTE_INDEPENDENT_CASES) assert.ok(cases.has(name), name);
  assert.ok(databaseSource.includes('databaseCheckCi()'), 'La prueba de base solo corre detrás de la guarda.');
});

test('pending isolation tests are explicit and reasoned', () => {
  for (const item of PENDING_ISOLATION_TESTS) {
    assert.ok(Number.isInteger(item.audit) && item.audit >= 1 && item.audit <= 15, JSON.stringify(item));
    assert.ok(item.reason.length >= 30, `Motivo insuficiente para la prueba ${item.audit}.`);
  }
});

// The net must bite. Each mutation below is applied to an in-memory copy; nothing is written to disk.
test('an unclassified new route fails', () => {
  const input = { ...real(), routes: [...routes, 'reports/matrix'] };
  assert.deepEqual(tenantIsolationProblems(input), ['Ruta sin clasificar en el manifiesto: reports/matrix']);
});

test('a new route registered for workspaces but not in the manifest fails', () => {
  const registry = new Map(real().registry).set('reports/matrix', '^reports/matrix$');
  const problems = tenantIsolationProblems({ ...real(), routes: [...routes, 'reports/matrix'], registry });
  assert.ok(problems.includes('Ruta sin clasificar en el manifiesto: reports/matrix'), problems.join('\n'));
});

test('an orphan manifest entry fails', () => {
  const manifest = {
    ...TENANT_ISOLATION_MANIFEST,
    'gone/route': { class: 'workspace' as const, cases: ['tickets-by-id'] },
  };
  assert.deepEqual(tenantIsolationProblems({ ...real(), manifest }), [
    'Entrada huérfana del manifiesto (no existe la ruta): gone/route',
  ]);
});

test('a case name that the database check does not declare fails', () => {
  const manifest = {
    ...TENANT_ISOLATION_MANIFEST,
    tickets: {
      class: 'workspace' as const,
      cases: [...(TENANT_ISOLATION_MANIFEST.tickets.cases ?? []), 'no-such-case'],
    },
  };
  assert.deepEqual(tenantIsolationProblems({ ...real(), manifest }), [
    'Caso inexistente en check-tenant-isolation-database.mjs para tickets: no-such-case',
  ]);
});

test('a workspace route with neither cases nor a pending reason fails', () => {
  const manifest = { ...TENANT_ISOLATION_MANIFEST, tickets: { class: 'workspace' as const } };
  const problems = tenantIsolationProblems({ ...real(), manifest });
  assert.ok(problems.includes('Ruta por workspace sin caso ni motivo pendiente: tickets'), problems.join('\n'));
});

test('a registered route classified outside the workspace class fails', () => {
  const manifest = {
    ...TENANT_ISOLATION_MANIFEST,
    tickets: { class: 'public' as const, justification: 'Intento de esconder una ruta registrada.' },
  };
  const problems = tenantIsolationProblems({ ...real(), manifest });
  assert.ok(problems.includes('Ruta despachada por workspace clasificada como public: tickets'), problems.join('\n'));
});

test('a workspace route that is neither registered nor scoped by its own URL fails', () => {
  const registry = new Map(real().registry);
  registry.delete('tickets');
  assert.deepEqual(tenantIsolationProblems({ ...real(), registry }), [
    'Ruta por workspace fuera del registro y sin URL propia de workspace: tickets',
  ]);
});

test('a registry pattern that does not dispatch its own import fails', () => {
  const registry = new Map(real().registry).set('tickets/[id]/messages', '^tickets/([^/]+)/mensajes$');
  assert.deepEqual(tenantIsolationProblems({ ...real(), registry }), [
    'El patrón del registro no despacha su propia ruta: tickets/[id]/messages (^tickets/([^/]+)/mensajes$)',
  ]);
});

test('a non-workspace route without justification fails', () => {
  const manifest = { ...TENANT_ISOLATION_MANIFEST, health: { class: 'public' as const, justification: ' ' } };
  assert.deepEqual(tenantIsolationProblems({ ...real(), manifest }), ['Ruta health (public) sin justificación.']);
});

test('a database case that no route or route-independent list references fails', () => {
  const cases = new Set(real().cases).add('forgotten-case');
  assert.deepEqual(tenantIsolationProblems({ ...real(), cases }), [
    'Caso de base de datos sin ruta ni lista independiente: forgotten-case',
  ]);
});
