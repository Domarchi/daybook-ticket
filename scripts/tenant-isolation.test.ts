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
  CANARY_EXACT_READS,
  CANARY_EXCLUDED,
  CANARY_READS,
  CANARY_TEXT_ONLY_READS,
  COVERED_ISOLATION_TESTS,
  ISOLATION_DATABASE_CHECK,
  auditCoverageProblems,
  PENDING_ISOLATION_TESTS,
  ROUTE_INDEPENDENT_CASES,
  TENANT_ISOLATION_MANIFEST,
  declaredIsolationCases,
  frozenClassificationProblems,
  registeredWorkspaceRoutes,
  tenantIsolationProblems,
  type FrozenClassification,
  type TenantRouteEntry,
} from './tenant-isolation-manifest';
import { DATABASE_CHECKS } from './database-check-target.mjs';

/**
 * Lista CONGELADA (I-1 de la revisión de F0). Una ruta nueva no puede entrar como `pending` ni fuera de la clase
 * `workspace` sin editar estas listas en el mismo PR, a la vista del revisor de seguridad.
 * - `pending`: rutas por workspace sin ningún caso. Es exacta: al cubrir una, quítala de aquí y baja el tope.
 * - `pendingCeiling`: solo puede bajar. Subirlo exige aprobación explícita del revisor de seguridad.
 * - `outsideWorkspace`: cada ruta fuera de la clase `workspace`, con su clase exacta.
 */
const FROZEN: FrozenClassification = {
  /**
   * `partial`: tienen casos, pero una parte de su lógica (escrita dentro de la propia ruta) no se ejercita. Exacta.
   * `tickets` y `tickets/[id]/messages` entraron aquí por la revisión I-2 (antes figuraban como cubiertas).
   */
  partial: ['tickets', 'tickets/[id]/messages'],
  pendingCeiling: 76,
  pending: [
    'alerts',
    'attachments',
    'attachments/[id]',
    'attachments/[id]/complete',
    'attachments/cleanup',
    'attachments/reserve',
    'attachments/upload',
    'automation/executions',
    'automation/rules',
    'automation/rules/[id]/versions',
    'automation/settings',
    'automation/simulate',
    'contact-phone',
    'email-inbound',
    'email-inbound/[id]/retry',
    'equipment/import',
    'equipment/mine',
    'equipment/mine/[id]',
    'escalations',
    'evolution/features',
    'fulfillments',
    'fulfillments/mine',
    'knowledge',
    'knowledge/[id]',
    'knowledge/[id]/publications',
    'knowledge/[id]/review',
    'knowledge/suggestions',
    'members/[id]/erase',
    'members/[id]/invite',
    'members/[id]/password-reset',
    'members/access-requests',
    'members/access-requests/decisions',
    'members/import',
    'members/invitations',
    'notifications',
    'notifications/process',
    'notifications/settings',
    'organization/catalog',
    'push',
    'push/diagnostics',
    'push/receipt',
    'push/test',
    'reports/company',
    'reports/monthly',
    'reports/monthly/[id]',
    'reports/monthly/[id]/download',
    'satisfaction',
    'saved-replies',
    'saved-replies/[id]',
    'security',
    'security/audit',
    'security/health',
    'security/policy',
    'security/sessions',
    'service-context',
    'service-context/[resource]/[id]',
    'service-context/assets/[id]/tickets',
    'service-context/contracts/[id]/documents',
    'service-policies',
    'service-policies/[scope]',
    'settings',
    'settings/logo',
    'task-templates',
    'ticket-tasks/[id]',
    'tickets/[id]/equipment',
    'tickets/[id]/followers',
    'tickets/[id]/fulfillment',
    'tickets/[id]/fulfillment/receipt',
    'tickets/[id]/organization',
    'tickets/[id]/progress',
    'tickets/[id]/relations',
    'tickets/[id]/service-context',
    'tickets/[id]/task-templates',
    'tickets/[id]/tasks',
    'tickets/classify',
    'workspace',
  ],
  outsideWorkspace: {
    'access-requests/intake': 'tenant-key',
    'account/push': 'other',
    'account/security': 'other',
    'account/security/sessions': 'other',
    assistant: 'other',
    'assistant/summary': 'other',
    'assistant/tickets/[id]/draft': 'other',
    'assistant/tickets/[id]/recap': 'other',
    'assistant/tickets/[id]/suggestions': 'other',
    'auth/[...all]': 'public',
    backups: 'platform-operator',
    'backups/schedule': 'platform-operator',
    'backups/schedule/[id]/download': 'platform-operator',
    'communications/unsubscribe': 'tenant-key',
    'control/accounts': 'control-signed',
    'control/accounts/email': 'control-signed',
    'control/accounts/invite': 'control-signed',
    'control/accounts/resend': 'control-signed',
    'control/campaigns': 'control-signed',
    'control/campaigns/cancel': 'control-signed',
    'control/companies': 'control-signed',
    'control/jobs': 'control-signed',
    'control/ping': 'control-signed',
    demo: 'other',
    health: 'public',
    'internal/automation-tick': 'other',
    'internal/backup-tick': 'other',
    'internal/inbound-tick': 'other',
    'internal/notification-tick': 'other',
    'internal/service-context-tick': 'other',
    'operator/workspaces': 'platform-operator',
    'operator/workspaces/[id]': 'platform-operator',
    preferences: 'other',
    setup: 'public',
    'webhooks/resend': 'other',
    'webhooks/resend/inbound': 'other',
    workspaces: 'other',
    'workspaces/[workspaceId]/[...path]': 'other',
    'workspaces/invitations/accept': 'other',
  },
};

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

test('pending and non-workspace routes match the frozen lists exactly', () => {
  assert.equal(FROZEN.pending.length, 76);
  assert.equal(Object.keys(FROZEN.outsideWorkspace).length, 39);
  assert.deepEqual(frozenClassificationProblems(TENANT_ISOLATION_MANIFEST, FROZEN), []);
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

test('the database check runs only in the disposable CI database, with no QA branch', () => {
  assert.match(databaseSource, /^const databaseCi = databaseCheckCi\(\);\nassert\.ok\(databaseCi, /m);
  for (const qa of ['DAYBOOK_QA_ALLOW_TEST_DATABASE', 'ep-falling-water', 'neon', 'if (!databaseCi)'])
    assert.ok(!databaseSource.includes(qa), `Sin rama QA: ${qa}`);
});

test('a per-tenant credential route is tenant-key, never public, and says what the key reveals', () => {
  const tenantKey = Object.entries(TENANT_ISOLATION_MANIFEST).filter(([, entry]) => entry.class === 'tenant-key');
  assert.deepEqual(
    tenantKey.map(([route]) => route),
    ['access-requests/intake', 'communications/unsubscribe'],
  );
  const reason = TENANT_ISOLATION_MANIFEST['access-requests/intake'].justification ?? '';
  for (const word of ['ownerId', 'clave', 'cuentas', 'invitaciones']) assert.ok(reason.includes(word), word);
  // E3: the opt-out link is a signed (ownerId, memberId) pair; it must say what it signs, what it does and what not.
  const optOut = TENANT_ISOLATION_MANIFEST['communications/unsubscribe'].justification ?? '';
  for (const word of [
    'BETTER_AUTH_SECRET',
    'ownerId',
    'memberId',
    'baja',
    'no devuelve',
    'no caduca',
    'lib/control-campaigns-model.ts:',
    'lib/control-campaigns.ts:',
  ])
    assert.ok(optOut.includes(word), `communications/unsubscribe: ${word}`);
  for (const [route, entry] of Object.entries(TENANT_ISOLATION_MANIFEST))
    if (entry.class === 'public') assert.ok(['auth/[...all]', 'health', 'setup'].includes(route), route);
});

/** Text of one `isolationCase('name', …)` up to the next case (or the end of the try block). */
function caseBody(name: string): string {
  const start = databaseSource.indexOf(`isolationCase('${name}'`);
  assert.ok(start >= 0, `No existe el caso ${name}.`);
  const next = databaseSource.indexOf('isolationCase(', start + 1);
  return databaseSource.slice(start, next < 0 ? undefined : next);
}

test('the operator case runs with a real platform operator and restores the setting', () => {
  const body = caseBody('workspace-url-membership');
  assert.match(body, /process\.env\.DAYBOOK_PLATFORM_OPERATOR_USER_IDS = operator;/);
  assert.match(body, /assert\.ok\(operatorGranted\(\{ userId: operator \}\)/);
  assert.match(body, /resolveWorkspaceAccess\(\{ userId: operator \}/);
  assert.match(
    body,
    /finally \{[\s\S]*delete process\.env\.DAYBOOK_PLATFORM_OPERATOR_USER_IDS[\s\S]*= previousOperators/,
  );
});

test('pending isolation tests are explicit and reasoned', () => {
  for (const item of PENDING_ISOLATION_TESTS) {
    assert.ok(Number.isInteger(item.audit) && item.audit >= 1 && item.audit <= 15, JSON.stringify(item));
    assert.ok(item.reason.length >= 30, `Motivo insuficiente para la prueba ${item.audit}.`);
  }
});

test('every audit test 1–15 is marked covered (with real cases) or pending', () => {
  const cases = declaredIsolationCases(databaseSource);
  assert.deepEqual(auditCoverageProblems(COVERED_ISOLATION_TESTS, PENDING_ISOLATION_TESTS, cases), []);
});

test('the 1–15 control bites: an unmarked audit test or a covered one without a real case fails', () => {
  const cases = declaredIsolationCases(databaseSource);
  const withoutThirteen = PENDING_ISOLATION_TESTS.filter(item => item.audit !== 13);
  assert.deepEqual(auditCoverageProblems(COVERED_ISOLATION_TESTS, withoutThirteen, cases), [
    'Prueba 13 de la auditoría sin marcar como cubierta ni pendiente.',
  ]);
  const ghost = [...COVERED_ISOLATION_TESTS, { audit: 2, cases: ['no-such-case'], scope: 'Un alcance cualquiera.' }];
  assert.deepEqual(auditCoverageProblems(ghost, PENDING_ISOLATION_TESTS, cases), [
    'La prueba 2 de la auditoría nombra un caso inexistente: no-such-case',
  ]);
  const outOfRange = [...PENDING_ISOLATION_TESTS, { audit: 16, reason: 'Una prueba que la auditoría no tiene.' }];
  assert.deepEqual(auditCoverageProblems(COVERED_ISOLATION_TESTS, outOfRange, cases), [
    'Número de prueba de la auditoría fuera de 1–15: 16',
  ]);
});

test('the pending list names the gaps the security review found', () => {
  const text = PENDING_ISOLATION_TESTS.map(item => item.reason).join('\n');
  for (const gap of ['authUser', 'cursor', 'ids de B en el cuerpo', 'arnés HTTP', 'clave del formulario'])
    assert.ok(text.includes(gap), `Falta en PENDING_ISOLATION_TESTS: ${gap}`);
  // m-3: el rol owner ya se siembra y tiene caso propio; no puede seguir figurando como hueco.
  assert.ok(!text.includes('rol owner'), 'El rol owner ya está cubierto (owner-role-scope).');
});

test('an owner is seeded in both workspaces and has its own case (m-3)', () => {
  assert.match(databaseSource, /owner: actor\('owner', 'owner'\),/);
  assert.ok(ROUTE_INDEPENDENT_CASES.includes('owner-role-scope'));
  assert.ok(COVERED_ISOLATION_TESTS.some(item => item.audit === 1 && item.cases.includes('owner-role-scope')));
  const owner = caseBody('owner-role-scope');
  for (const call of [
    'resolveWorkspaceAccess',
    'getTicketPage',
    'getTicket(',
    'patchTicket(',
    'getMember(',
    'createBusinessExport(',
    'getAgentMetrics(',
  ])
    assert.ok(owner.includes(call), `owner-role-scope no ejercita ${call}`);
  assert.match(owner, /deniedWith\(403\)/);
  assert.match(owner, /deniedWith\(404\)/);
  // The owner also joins the staff loops that already exist, as target and as actor.
  assert.match(caseBody('staff-sees-own-workspace-only'), /\['owner', 'admin', 'agent'\]/);
  assert.match(caseBody('tickets-by-id'), /\['owner', 'admin', 'agent', 'own1', 'manager1'\]/);
  assert.match(caseBody('ticket-patch-foreign-ids'), /\[B\.actors\.owner, B\.actors\.admin, B\.actors\.agent\]/);
  assert.match(caseBody('ticket-patch-foreign-ids'), /\[A\.actors\.owner, A\.actors\.admin, A\.actors\.agent\]/);
  assert.match(caseBody('assignment-rules-and-availability'), /A\.actors\.owner\.member\.id/);
});

test('isolation cases also prove A sees its own content (m-2 positive controls)', () => {
  const views = caseBody('saved-views');
  assert.match(views, /\[A\.view\]/);
  assert.ok(views.includes('`${A.marker} vista`'));
  const metrics = caseBody('agent-metrics');
  for (const needle of ['report.agents', 'currentOpen', 'A.actors.agent.member.id', 'A.actors.owner.member.id'])
    assert.ok(metrics.includes(needle), `agent-metrics sin control positivo: ${needle}`);
  // F6: the monthly balance of A has A's staff, A's tickets and the activity of A's agent.
  const monthly = caseBody('monthly-metrics');
  for (const needle of ['report.balance', 'activeDays', 'A.actors.agent.member.id', 'A.actors.owner.member.id'])
    assert.ok(monthly.includes(needle), `monthly-metrics sin control positivo: ${needle}`);
  // F6 permisos: a person of B is a 400 for A's admins, and A's agent asking for B's agent gets only their own row.
  for (const needle of [
    'withMember(B.actors.agent.member.id)',
    "{ person: agent, scope: 'member' }",
    '{ person: agent }',
    'getMonthlyMetrics(client, A.actors.agent, asked)',
    'deniedWith(403)',
  ])
    assert.ok(monthly.includes(needle), `monthly-metrics sin control de permisos: ${needle}`);
  assert.match(monthly, /deniedWith\(400\)/);
  const exported = caseBody('business-export');
  for (const needle of ['allTicketsOf(A)', 'A.companies', 'A.attachments.own1', '`${A.marker} archivo`', 'A.view'])
    assert.ok(exported.includes(needle), `business-export sin control positivo: ${needle}`);
});

test('F0b canary: every listed lib read runs as each actor of A, never returns B and sees A', () => {
  assert.ok(ROUTE_INDEPENDENT_CASES.includes('canary-reads'));
  assert.ok(COVERED_ISOLATION_TESTS.some(item => item.audit === 7 && item.cases.includes('canary-reads')));
  const body = caseBody('canary-reads');
  // The list in the manifest is exactly the reads the case declares, in order, and the case really calls each one.
  const declared = [...body.matchAll(/canary\(\s*'([A-Za-z]+)'/g)].map(match => match[1]);
  assert.deepEqual(declared, [...CANARY_READS]);
  // m-3 (revisión F0b r1): the exact number, not a floor. Removing a read means editing this line in the same PR.
  // F1: + listWorkspaceMembers and listMemberAreas. F2: + lockRequesterSnapshot.
  assert.equal(CANARY_READS.length, 88, `Lecturas del canario: ${CANARY_READS.length}`);
  for (const name of CANARY_READS) assert.match(body, new RegExp(`\\b${name}\\(`), `El canario no llama ${name}`);
  // What stays out is explicit, reasoned and not also claimed as covered.
  for (const [name, reason] of Object.entries(CANARY_EXCLUDED)) {
    assert.ok(!CANARY_READS.includes(name), `${name} figura cubierta y excluida a la vez`);
    assert.ok(reason.length >= 30, `Motivo insuficiente para excluir ${name}`);
  }
  for (const name of ['getTicketFeedVersion', 'downloadAttachment', 'workspaceOnboarding', 'listPlatformWorkspaces'])
    assert.ok(CANARY_EXCLUDED[name], `Falta el motivo de exclusión de ${name}`);
  // Every actor of A, the marker of B (and its ids) as forbidden text, and the positive control with A's marker.
  assert.match(body, /const everyone = \[\.\.\.staff, \.\.\.clients\]/);
  assert.match(body, /const staff = \['owner', 'admin', 'agent'\]/);
  assert.match(body, /const clients = \['own1', 'manager1'\]/);
  assert.match(body, /const forbidden = \[\s*B\.marker,\s*B\.ownerId,\s*B\.organizationId,/);
  assert.match(body, /text\.includes\(A\.marker\)/);
  // B carries its marker in fields the base seed does not have, and the features those reads need are on.
  for (const table of [
    'savedReplies',
    'ticketTasks',
    'ticketEvents',
    'ticketRelations',
    'workOrganizationCatalog',
    'ticketOrganization',
    'mailOutbox',
    'evolutionFeatures',
    // I-5 (revisión F0b r1): the configuration, automation and request tables the base seed leaves empty.
    'automationSettings',
    'automationJobHealth',
    'automationRules',
    'automationRuleVersions',
    'taskTemplates',
    'automationEvents',
    'automationExecutions',
    'servicePolicies',
    'escalationSettings',
    'accessRequests',
    'workspaceLogos',
    'pushSubscriptions',
    'serviceContextReminders',
    'serviceContextJobHealth',
    'notificationJobHealth',
    'settings',
  ])
    assert.ok(body.includes(`INSERT INTO "${table}"`), `El canario no siembra ${table}`);
  assert.match(body, /createMonthlyReport\(B\.actors\.admin/);
  // The seed of the canary is removed by the case itself, before other-workspace-unchanged compares B.
  assert.match(body, /finally \{\s*await removeCanary\(\);/);
});

test('F1 member-areas: the area catalog and the user attributes are refused across workspaces, with controls', () => {
  const body = caseBody('member-areas');
  for (const needle of [
    // A's administrator sees A's areas only; a client only their own; a client without area none.
    'listMemberAreas(A.actors.admin)',
    'listMemberAreas(A.actors.own1)',
    'listMemberAreas(A.actors.manager1)',
    // B's area through A: 404 on change, and an agent cannot create one.
    'for (const id of [B.area, randomUUID()])',
    'updateMemberArea(A.actors.admin, id,',
    'createMemberArea(A.actors.agent',
    // The composite foreign key refuses an area of another workspace even without the API.
    "'23503'",
    // A person of A through B's administrator: 404; B's area for a person of A: 400; staff with a job title: 400.
    'updateMember(B.actors.admin, A.actors.own2.member.id',
    'updateMember(A.actors.admin, A.actors.own2.member.id, { areaId: B.area })',
    'updateMember(A.actors.admin, A.actors.agent.member.id',
    // Positive control: A's area for A's person works and the audit keeps the old and the new value.
    '"detailJson"',
    // The CSV import: B's area (and an archived one of A) is an unknown area, a row problem; A's own area passes.
    'importCsv(`${B.marker} área`)',
    'importCsv(`${A.marker} área archivada`)',
    'importCsv(`${A.marker} área`)',
    'previewMemberImport(A.actors.admin',
    'fingerprint(B)',
  ])
    assert.ok(body.includes(needle), `member-areas sin la comprobación: ${needle}`);
  // The seed gives each workspace an active and an archived area and own1 a job title, an area and a category.
  assert.match(databaseSource, /s\.area = randomUUID\(\)/);
  assert.match(databaseSource, /s\.archivedArea = randomUUID\(\)/);
  assert.match(databaseSource, /areas: await read\(/);
  assert.match(databaseSource, /'members',\s*'memberAreas',/);
  const canaryBody = caseBody('canary-reads');
  assert.match(canaryBody, /B\.area,\s*B\.archivedArea,/);
  // A client's answers never carry the category, at any depth.
  assert.match(canaryBody, /hasKeyDeep\(result, 'userTier'\)/);
});

test('F2 canary: the new ticket columns by role, the new read by exact value, and B untouched in them', () => {
  const canaryBody = caseBody('canary-reads');
  // Every read: no requesterTier for an agent or a client; no source, job title or area for a client.
  assert.match(canaryBody, /hasKeyDeep\(result, 'requesterTier'\)/);
  assert.match(
    canaryBody,
    /for \(const field of \['prioritySource', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'\]\)/,
  );
  // own1's ticket carries a source and a snapshot with each workspace's marker and area, put back by removeCanary.
  assert.match(canaryBody, /"prioritySource"='tier',"requesterTier"='high',"requesterJobTitle"=\$1/);
  assert.match(canaryBody, /"prioritySource"='default',"requesterTier"=NULL/);
  // The two exact reads.
  assert.ok(CANARY_EXACT_READS.getConversationPage.startsWith('F2:'));
  assert.ok(CANARY_EXACT_READS.lockRequesterSnapshot.startsWith('F2:'));
  assert.match(canaryBody, /lockRequesterSnapshot\(tx, fresh\.ownerId, B\.actors\.own1\.member\.id\)/);
  assert.match(canaryBody, /foreign: \{ \.\.\.NO_REQUESTER_SNAPSHOT \}/);
  // F2 r2 (m-1): the list, «Prioridad alta» and the feed compare the F2 values by ticket too, from SQL by role.
  for (const name of ['getTicketPage', 'getElevatedTickets', 'getTicketFeed']) {
    assert.match(CANARY_EXACT_READS[name], /F2 r2 \(m-1\)/, name);
    const start = canaryBody.indexOf(`await canary('${name}'`);
    const block = canaryBody.slice(start, canaryBody.indexOf('await canary(', start + 1));
    assert.ok(start >= 0, name);
    assert.match(block, /priorityFieldsOf\(actor, /, `${name}: lo esperado por valor`);
    assert.match(block, /priorityFieldsIn\(/, `${name}: lo leído por valor`);
  }
  assert.match(
    canaryBody,
    /"requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName" FROM tickets WHERE "ownerId"=\$1/,
  );
  assert.match(
    canaryBody,
    /actor\.role === 'client'\s*\?\s*\[\]\s*:\s*PRIORITY_KEYS\.filter\(field => actor\.role !== 'agent' \|\| field !== 'requesterTier'\)/,
  );
  // What A must never change in B includes the priority, its source, the snapshot and the outcome priorities.
  assert.match(
    databaseSource,
    /version,priority,"prioritySource","requesterTier","requesterJobTitle","requesterAreaId"/,
  );
  assert.match(databaseSource, /slaOutcomes: await read\(/);
});

test('F0b canary: aggregates are compared by exact value, not only by text', () => {
  const body = caseBody('canary-reads');
  // Every canary read is classified once: exact value, or text only with its reason.
  for (const name of CANARY_READS)
    assert.equal(
      Number(name in CANARY_EXACT_READS) + Number(name in CANARY_TEXT_ONLY_READS),
      1,
      `${name}: debe figurar en CANARY_EXACT_READS o en CANARY_TEXT_ONLY_READS, y solo en una`,
    );
  for (const name of [...Object.keys(CANARY_EXACT_READS), ...Object.keys(CANARY_TEXT_ONLY_READS)])
    assert.ok(CANARY_READS.includes(name), `${name} no es una lectura del canario`);
  for (const [name, how] of Object.entries(CANARY_EXACT_READS))
    assert.ok(how.length >= 30, `Falta cómo se calcula lo esperado de ${name}`);
  for (const [name, reason] of Object.entries(CANARY_TEXT_ONLY_READS))
    assert.ok(reason.length >= 30, `Falta el motivo de ${name} (solo texto)`);
  // At least the ticket counts, the departments and the metrics and reports.
  for (const name of [
    'getTicketCounts',
    'getElevatedTickets',
    'getTicketDepartments',
    'getTicketFeed',
    'getAgentMetrics',
    'getMonthlyMetrics',
    'getCompanyOperationalReport',
    'getMonthlyReport',
    'listMonthlyReports',
    'getSatisfactionReport',
    'getAlertsPage',
    'createBusinessExport',
  ])
    assert.ok(name in CANARY_EXACT_READS, `${name} debe compararse por valor exacto`);
  // The case declares `exact:` in exactly the reads the manifest lists as exact.
  const calls = body.split(/await canary\(\s*/).slice(1);
  const withExact = calls
    .filter(call => /\bexact: \{/.test(call))
    .map(call => /^'([A-Za-z]+)'/.exec(call)?.[1])
    .sort();
  assert.deepEqual(withExact, Object.keys(CANARY_EXACT_READS).sort());
  // The expectation is computed before the read, from A's ownerId, and compared with deepEqual.
  assert.match(
    body,
    /const expected = exact \? await exact\.expected\(A\.actors\[key\]\) : undefined;\s*const result = await read/,
  );
  assert.match(body, /assert\.deepEqual\(\s*exact\.actual\(result, A\.actors\[key\]\),\s*expected,/);
  assert.match(body, /filter\(row => canAccessTicket\(actor, row\)\)/);
  // Dashboard 1: the elevated filter of getTicketPage is read by value, A has open high/urgent tickets that differ by
  // actor (and a resolved urgent one), and every card of the Resumen equals the total of the list it opens.
  assert.match(body, /const elevatedQuery = query\(\{ queue: 'open', priority: 'elevated' \}\);/);
  assert.match(body, /elevated: await getTicketPage\(actor, elevatedQuery\)/);
  assert.match(body, /\['urgent', A\.tickets\.own2, A\.ownerId\]/);
  assert.match(body, /assert\.equal\(all\.total, counts\[field\]/);
  // «Prioridad alta» of «Mis tickets» by value (r2, I-2): getElevatedTickets with { mine: true } against the list of
  // A's visible tickets assigned to the actor, and the feed's two lists (all and mine), not crossed.
  assert.match(
    body,
    /const mineOf = \(actor, rows\) => rows\.filter\(row => row\.assigneeMemberId === actor\.member\.id\);/,
  );
  assert.match(body, /mine: await getElevatedTickets\(actor, \{ mine: true \}\)/);
  assert.match(body, /mine: elevatedListOf\(mineOf\(actor, rows\)\)/);
  const feedCall = body.slice(
    body.indexOf("await canary('getTicketFeed'"),
    body.indexOf("await canary('getContactPage'"),
  );
  assert.match(feedCall, /elevated: actor\.role === 'client' \? null : elevatedListsOf\(actor, rows\)/);
  assert.match(feedCall, /all: feed\.elevatedTickets\.all\.map\(ticket => ticket\.id\)/);
  assert.match(feedCall, /mine: feed\.elevatedTickets\.mine\.map\(ticket => ticket\.id\)/);
  // r2, m-2: every «mine» counter has a positive case in A, and resolved and overdue fall on different actors (own2,
  // solved, held by the agent that solved it; noCompany, open and overdue, held by the owner).
  assert.match(
    body,
    /const assignOnly = 'UPDATE tickets SET "assigneeMemberId"=\$1,assignee=\$2 WHERE id=\$3 AND "ownerId"=\$4';/,
  );
  assert.match(body, /await pool\.query\(assignOnly, \[agent\.id, agent\.name, A\.tickets\.own2, A\.ownerId\]\);/);
  assert.match(body, /await pool\.query\(assignOnly, \[owner\.id, owner\.name, A\.tickets\.noCompany, A\.ownerId\]\);/);
  assert.match(body, /\['owner', 3, 1, 0, 1, 1\],/);
  assert.match(body, /\['agent', 3, 1, 1, 0, 1\],/);
  assert.match(CANARY_EXACT_READS.getElevatedTickets, /mine: true/);
  assert.match(CANARY_EXACT_READS.getTicketFeed, /elevatedTickets/);
  assert.match(body, /"dueAt"=\$5,priority=\$6 WHERE id=\$7 AND "ownerId"=\$8/, 'removeCanary restaura la prioridad');
  // B is distinguishable in aggregates: its own department with its marker, other states and an assignee A lacks.
  assert.match(databaseSource, /own1: \{ department: `\$\{s\.marker\} depto`/);
  assert.match(databaseSource, /status: 'resolved' \}/);
  assert.match(databaseSource, /status: 'closed' \}/);
  // And rows of B that point at ids of A, so filters by A's company, assignee or requester do not hide a leak.
  for (const needle of [
    'requester.id',
    'A.companies[0]',
    'agent.id',
    'B.canary.crossReport',
    'B.canary.crossMail',
    // F6: a reply and a status change of B on A's ticket, by A's agent, on another day (days with activity).
    'B.canary.crossReply',
    'B.canary.crossStatus',
  ])
    assert.ok(body.includes(needle), `El canario no siembra la fila cruzada de B: ${needle}`);
  assert.match(body, /DELETE FROM messages WHERE id=\$1 AND "ownerId"=\$2/, 'removeCanary borra la respuesta cruzada');
  assert.match(body, /if \(B\.cross\) await pool\.query\('DELETE FROM tickets WHERE id=\$1 AND "ownerId"=\$2'/);
  assert.match(body, /for \(const row of A\.shapedFrom \?\? \[\]\)/);
});

test('F0b canary: every read has a positive control and B has rows those reads could leak', () => {
  // I-5 (revisión F0b r1): a read that returns nothing in A proves nothing. Each call checks A's marker (`sees:`) or
  // compares the value computed only from A (`exact:`); the only exception is listed here with its reason.
  const TICKET_SIDE =
    'Lee algo que cuelga del ticket de A (presencia, progreso, encuesta, entrega, sugerencias, resumen); la prueba solo comprueba que no aparezca B, no que aparezca algo de A. Control positivo pendiente en F0c.';
  const WITHOUT_POSITIVE_CONTROL: Record<string, string> = {
    // m-8 (revisión F0b r2): listControlJobs has SQL of its own (lib/control-jobs.ts); no other read covers it.
    listControlJobs:
      'Solo frases y estados, con SQL propio (salud, configuración, conteo de correo, recordatorios pendientes); ninguna otra lectura lo cubre. Control positivo pendiente en F0c.',
    readTicketPresence: TICKET_SIDE,
    readPublicTicketProgress: TICKET_SIDE,
    getTicketSatisfaction: TICKET_SIDE,
    ticketMailDelivery: TICKET_SIDE,
    readSuggestions: TICKET_SIDE,
    readRecap: TICKET_SIDE,
    notificationRecipients:
      'Destinatarios de avisos de A; la prueba solo comprueba que no aparezca B, no que aparezca alguien de A. Control positivo pendiente en F0c.',
    portalNotices:
      'Comunicados vigentes para el actor; la prueba solo comprueba que no aparezca B, no que aparezca uno de A. Control positivo pendiente en F0c.',
  };
  const body = caseBody('canary-reads');
  const calls = body.split(/await canary\(\s*/).slice(1);
  const unchecked = calls
    .filter(call => !/\b(sees|exact):/.test(call))
    .map(call => /^'([A-Za-z]+)'/.exec(call)?.[1])
    .sort();
  assert.deepEqual(unchecked, Object.keys(WITHOUT_POSITIVE_CONTROL).sort());
  // The reads Strange listed as unable to see a leak are now seeded in B (or point at ids of A) and checked in A.
  for (const name of [
    'getAutomationSettings',
    'listAutomationRules',
    'listAutomationRuleVersions',
    'listTaskTemplates',
    'listAutomationExecutions',
    'listServiceReminders',
    'listServicePolicies',
    'getServicePolicy',
    'getEscalationPolicy',
    'readAccessRequests',
    'getReminderHealth',
    'getEvolutionFeatures',
    'readLogo',
    'getPushSubscriptionStatus',
    'getServiceReminderConfig',
    'getNotificationConfig',
    'getSettings',
    'workspaceDeliveryContext',
    'workspaceBrandByOwner',
  ]) {
    assert.ok(CANARY_READS.includes(name), `${name} debe seguir en el canario`);
    assert.ok(!/no siembra|vacío o 0 en A y en B/.test(CANARY_TEXT_ONLY_READS[name] ?? ''), name);
  }
  // What the canary cannot seed leaves it, with its reason, and is not claimed as covered.
  assert.ok(CANARY_EXCLUDED.inboundMailHealth, 'inboundMailHealth debe figurar excluida con su motivo');
  assert.ok(!Object.values(CANARY_TEXT_ONLY_READS).some(reason => /no siembra en ningún workspace/.test(reason)));
  // Rows of B pointing at ids of A, so the second filter (rule, organization, member, recipient) cannot hide a leak.
  for (const needle of [
    'B.canary.crossVersion',
    'B.canary.crossPolicy',
    'B.canary.crossRequest',
    'B.canary.crossPush',
    'B.canary.crossReminders',
  ])
    assert.ok(body.includes(needle), `El canario no siembra la fila cruzada de B: ${needle}`);
  // One-row reads: B is seeded BEFORE A, so an unfiltered first row is B's (or a third workspace's), never A's.
  assert.match(body, /await seedConfig\(B\);\s*await seedConfig\(A\);/);
  assert.match(body, /await plant\(B\);\s*await plant\(A\);/);
});

test('F0b canary (I-7, revisión F0b r2): one-row reads have a foreign row an unfiltered read would return', () => {
  const body = caseBody('canary-reads');
  // A's notificationSettings row is created by getTicketFeed in ticket-search-and-counts, long before seedConfig, and
  // A's organization goes in before B's: only a decoy seeded before seed(A) can precede A's rows in those tables.
  assert.match(databaseSource, /await seedDecoy\(\);\s*await seed\(A\);\s*await seed\(B\);/);
  const decoy = databaseSource.slice(databaseSource.indexOf('async function seedDecoy('));
  const decoyBody = decoy.slice(0, decoy.indexOf('\n}\n'));
  for (const table of ['organizations', '"workspaceProfiles"', '"settings"', '"notificationSettings"'])
    assert.ok(decoyBody.includes(`INSERT INTO ${table}`), `El señuelo no siembra ${table}`);
  // Its ids sort before any random UUID or qa-iso-<label>, so an ordered (merge) join also puts it first.
  assert.match(databaseSource, /ownerId: `000000000-qa-iso-decoy-\$\{run\}`/);
  assert.match(databaseSource, /organizationId: `000000000-qa-iso-decoy-org-\$\{run\}`/);
  assert.match(body, /const forbidden = \[[\s\S]*?DECOY\.marker,\s*DECOY\.ownerId,\s*DECOY\.organizationId,\s*\];/);
  for (const table of ['notificationSettings', 'settings', 'workspaceProfiles', 'organizations'])
    assert.ok(
      databaseSource.includes(`DELETE FROM "${table}" WHERE "ownerId"=$1', [DECOY.ownerId]`),
      `La limpieza no borra el señuelo de ${table}`,
    );
  // serviceContextNotificationSettings: B's row before A's (seedConfig), and the main query compared by exact value.
  assert.ok(body.includes('INSERT INTO "serviceContextNotificationSettings"'), 'seedConfig no siembra la config.');
  assert.ok(CANARY_EXACT_READS.getServiceReminderConfig, 'getServiceReminderConfig debe compararse por valor exacto');
  const tablesStart = databaseSource.indexOf('const CANARY_TABLES');
  const tables = databaseSource.slice(tablesStart, databaseSource.indexOf('];', tablesStart));
  assert.ok(tables.includes("'serviceContextNotificationSettings'"), 'CANARY_TABLES no limpia la configuración');
  // The manifest says the truth about each one: which foreign row precedes A's, and that the order is physical.
  for (const name of ['getNotificationConfig', 'workspaceDeliveryContext', 'workspaceBrandByOwner'])
    assert.match(CANARY_EXACT_READS[name] ?? '', /señuelo/, name);
  assert.match(CANARY_EXACT_READS.getServiceReminderConfig ?? '', /B antes que A/);
  const manifestSource = readFileSync(join(root, 'scripts', 'tenant-isolation-manifest.ts'), 'utf8');
  const caveatStart = manifestSource.indexOf('Las de una sola fila');
  const caveat = manifestSource.slice(caveatStart, manifestSource.indexOf('Clave: lectura', caveatStart));
  for (const word of ['señuelo', 'getTicketFeed', 'orden físico'])
    assert.ok(caveat.includes(word), `La salvedad del manifiesto no menciona ${word}`);
  const seven = COVERED_ISOLATION_TESTS.find(item => item.audit === 7 && item.cases.includes('canary-reads'));
  assert.match(seven?.scope ?? '', /señuelo/);
});

test('justifications describe what the code really does', () => {
  const push = TENANT_ISOLATION_MANIFEST['account/push'].justification ?? '';
  assert.ok(push.includes('userId') && !push.includes('ownerId y memberId de la sesión'), push);
  for (const [route, entry] of Object.entries(TENANT_ISOLATION_MANIFEST))
    if (route.startsWith('tickets/[id]/') && entry.pending)
      assert.ok(!/pasa por getTicket\/lockTicket/.test(entry.pending), route);
  assert.match(TENANT_ISOLATION_MANIFEST['tickets/[id]/relations'].pending ?? '', /authorizedPair/);
  for (const route of ['relations', 'organization', 'service-context', 'task-templates', 'tasks'])
    assert.match(TENANT_ISOLATION_MANIFEST[`tickets/[id]/${route}`].pending ?? '', /segundo id en el cuerpo/, route);
  // Verificado en el código: followers solo recibe { following } y tickets/[id]/equipment solo tiene GET.
  for (const route of ['followers', 'equipment'])
    assert.doesNotMatch(TENANT_ISOLATION_MANIFEST[`tickets/[id]/${route}`].pending ?? '', /segundo id/, route);
  const body = PENDING_ISOLATION_TESTS.find(item => item.reason.startsWith('ids de B en el cuerpo'))?.reason ?? '';
  assert.match(body, /followers \(solo \{ following \}\) y tickets\/\[id\]\/equipment \(solo GET\) no reciben/);
});

test('E3 control campaigns are control-signed and say where their ownerId comes from', () => {
  for (const route of ['control/campaigns', 'control/campaigns/cancel']) {
    const entry = TENANT_ISOLATION_MANIFEST[route];
    assert.equal(entry.class, 'control-signed', route);
    for (const word of ['HMAC', 'nonce', 'DAYBOOK_CONTROL_MEMBER_ID', 'ownerId', 'lib/control-campaigns.ts:'])
      assert.ok(entry.justification?.includes(word), `${route}: ${word}`);
  }
  assert.match(TENANT_ISOLATION_MANIFEST['control/campaigns/cancel'].justification ?? '', /M-1/);
});

test('E4 control invite routes are control-signed with the real case control-invite, not pending', () => {
  for (const route of ['control/companies', 'control/accounts/invite']) {
    const entry = TENANT_ISOLATION_MANIFEST[route];
    assert.equal(entry.class, 'control-signed', route);
    assert.deepEqual(entry.cases, ['control-invite'], route);
    assert.equal(entry.pending, undefined, route);
    for (const word of ['HMAC', 'nonce', 'DAYBOOK_CONTROL_MEMBER_ID', 'ownerId', 'lib/control-invite.ts:'])
      assert.ok(entry.justification?.includes(word), `${route}: ${word}`);
  }
  const body = caseBody('control-invite');
  for (const needle of [
    'controlMemberAccess(A.actors.admin.member.id)',
    'listControlCompanies(database, controlA)',
    'B.marker',
    'companyId: B.companies[0]',
    "'company_not_found'",
    'B.actors[key].member.email',
    "'would_invite'",
    'fingerprint(B)',
    'requestId: shared',
  ])
    assert.ok(body.includes(needle), `control-invite no ejercita: ${needle}`);
  // A control-signed route may cite a case only if it exists; any other class still may not.
  const ghost = {
    ...TENANT_ISOLATION_MANIFEST,
    'control/companies': { ...TENANT_ISOLATION_MANIFEST['control/companies'], cases: ['no-such-case'] },
  };
  assert.ok(
    tenantIsolationProblems({ ...real(), manifest: ghost }).includes(
      'Caso inexistente en check-tenant-isolation-database.mjs para control/companies: no-such-case',
    ),
  );
  const wrongClass = {
    ...TENANT_ISOLATION_MANIFEST,
    health: { ...TENANT_ISOLATION_MANIFEST.health, cases: ['tickets-by-id'] },
  };
  assert.deepEqual(tenantIsolationProblems({ ...real(), manifest: wrongClass }), [
    'Ruta health (public) no debe declarar casos por workspace.',
  ]);
});

test('E3 notices is a covered workspace route: real case with ids of B, positive controls and B fingerprinted', () => {
  assert.deepEqual(TENANT_ISOLATION_MANIFEST.notices, { class: 'workspace', cases: ['campaigns-and-notices'] });
  assert.ok(!FROZEN.pending.includes('notices') && !FROZEN.partial.includes('notices'));
  assert.ok(COVERED_ISOLATION_TESTS.some(item => item.audit === 1 && item.cases.includes('campaigns-and-notices')));
  const body = caseBody('campaigns-and-notices');
  for (const needle of [
    // /api/notices (session): read and «Entendido» with B's campaign id; a corrupted cross-owner recipient row.
    'portalNotices(database, A.actors.own1)',
    'dismissPortalNotice(database, A.actors[key], B.campaign)',
    'B.campaign, A.ownerId, A.actors.own2.member.id',
    '`${A.marker} aviso`',
    // control/campaigns and control/campaigns/cancel, with the real control account of A.
    'controlMemberAccess(A.actors.admin.member.id)',
    'listCampaigns(database, control)',
    'cancelCampaign(database, control, B.campaign)',
    'companyId: B.companies[0]',
    'cancelCampaign(database, control, A.campaign)',
    // communications/unsubscribe: a (ownerId, memberId) pair that mixes workspaces finds no one.
    'recordOptOut(database, A.ownerId, B.actors[key].member.id)',
    'recordOptOut(database, B.ownerId, A.actors.own1.member.id)',
    'deniedWith(404)',
    'deniedWith(400)',
  ])
    assert.ok(body.includes(needle), `campaigns-and-notices no ejercita: ${needle}`);
  for (const table of ['controlCampaigns', 'controlCampaignRecipients', 'communicationOptOuts']) {
    const fingerprinted = new RegExp(`async function fingerprint[\\s\\S]*FROM "${table}"[\\s\\S]*^try \\{`, 'm');
    assert.match(databaseSource, fingerprinted, `huella de B: ${table}`);
    assert.match(databaseSource, new RegExp(`for \\(const table of \\[[^\\]]*'${table}'`), `limpieza: ${table}`);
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

// The frozen lists must bite too (in memory only): a new route cannot slip in as pending, public, other or a new class.
const frozen = (manifest: Record<string, TenantRouteEntry>, lists: FrozenClassification = FROZEN) =>
  frozenClassificationProblems(manifest, lists);

test('a new route classified as pending is not in the frozen list and fails', () => {
  const manifest = { ...TENANT_ISOLATION_MANIFEST, 'reports/matrix': { class: 'workspace' as const, pending: 'x' } };
  assert.deepEqual(frozen(manifest), ['Ruta pending fuera de la lista congelada: reports/matrix']);
});

test('a covered route that falls back to pending fails', () => {
  const manifest = {
    ...TENANT_ISOLATION_MANIFEST,
    'tickets/search': { class: 'workspace' as const, pending: 'Más tarde.' },
  };
  assert.deepEqual(frozen(manifest), ['Ruta pending fuera de la lista congelada: tickets/search']);
});

for (const kind of ['public', 'other', 'control-signed', 'platform-operator', 'nueva'] as const)
  test(`a new route classified as ${kind} is not in the frozen list and fails`, () => {
    const entry = { class: kind, justification: 'Una frase cualquiera.' } as unknown as TenantRouteEntry;
    const manifest = { ...TENANT_ISOLATION_MANIFEST, 'reports/matrix': entry };
    assert.deepEqual(frozen(manifest), [
      `Ruta fuera de workspace no congelada o con otra clase: reports/matrix (${kind})`,
    ]);
  });

test('an unknown route class fails the base check too', () => {
  const entry = { class: 'nueva', justification: 'Una frase cualquiera.' } as unknown as TenantRouteEntry;
  const problems = tenantIsolationProblems({ ...real(), manifest: { ...TENANT_ISOLATION_MANIFEST, health: entry } });
  assert.deepEqual(problems, ['Clase desconocida para health: nueva']);
});

test('moving a frozen non-workspace route to another class fails', () => {
  const manifest = {
    ...TENANT_ISOLATION_MANIFEST,
    preferences: { class: 'public' as const, justification: 'Ahora pública.' },
  };
  assert.deepEqual(frozen(manifest), [
    'Ruta fuera de workspace no congelada o con otra clase: preferences (public)',
    'Ruta congelada como other que ya no lo es: preferences',
  ]);
});

test('the pending ceiling can only go down', () => {
  const grown = { ...FROZEN, pending: [...FROZEN.pending, 'reports/matrix'] };
  const manifest = { ...TENANT_ISOLATION_MANIFEST, 'reports/matrix': { class: 'workspace' as const, pending: 'x' } };
  assert.deepEqual(frozen(manifest, grown), ['La lista pending creció por encima del tope: 77 > 76']);
  // Covering a pending route must also shrink the list and lower the ceiling: no slack is left for a later one.
  const covered = { ...TENANT_ISOLATION_MANIFEST, alerts: { class: 'workspace' as const, cases: ['tickets-by-id'] } };
  assert.deepEqual(frozen(covered), ['Ruta congelada como pending que ya no lo es (quítala y baja el tope): alerts']);
  const shrunk = { ...FROZEN, pending: FROZEN.pending.filter(route => route !== 'alerts') };
  assert.deepEqual(frozen(covered, shrunk), ['El tope de pending tiene holgura: baja pendingCeiling a 75']);
  assert.deepEqual(frozen(covered, { ...shrunk, pendingCeiling: 75 }), []);
});

test('a frozen non-workspace route that disappears from its class fails', () => {
  const manifest: Record<string, TenantRouteEntry> = { ...TENANT_ISOLATION_MANIFEST };
  delete manifest.health;
  assert.deepEqual(frozen(manifest), ['Ruta congelada como public que ya no lo es: health']);
});

test('PATCH tickets/[id] is defended with ids of the other workspace in the body', () => {
  assert.ok(TENANT_ISOLATION_MANIFEST['tickets/[id]'].cases?.includes('ticket-patch-foreign-ids'));
  assert.ok(declaredIsolationCases(databaseSource).has('ticket-patch-foreign-ids'));
  for (const field of ['assigneeMemberId', 'requesterMemberId', 'customerCompanyId'])
    assert.match(databaseSource, new RegExp(`patchTicket\\([^)]*\\b${field}\\b`), `ticket-patch-foreign-ids: ${field}`);
});

test('a route whose in-route logic is untested is partial, with a concrete reason', () => {
  for (const route of FROZEN.partial) {
    const entry = TENANT_ISOLATION_MANIFEST[route];
    assert.ok(entry.cases?.length && (entry.pending?.length ?? 0) >= 40, route);
  }
});

test('a new partial route, or a partial route quietly marked covered, fails', () => {
  const manifest = {
    ...TENANT_ISOLATION_MANIFEST,
    'reports/matrix': { class: 'workspace' as const, cases: ['tickets-by-id'], pending: 'Falta el resto.' },
    tickets: { class: 'workspace' as const, cases: TENANT_ISOLATION_MANIFEST.tickets.cases },
  };
  assert.deepEqual(frozen(manifest), [
    'Ruta partial fuera de la lista congelada: reports/matrix',
    'Ruta congelada como partial que ya no lo es: tickets',
  ]);
});

test('a database case that no route or route-independent list references fails', () => {
  const cases = new Set(real().cases).add('forgotten-case');
  assert.deepEqual(tenantIsolationProblems({ ...real(), cases }), [
    'Caso de base de datos sin ruta ni lista independiente: forgotten-case',
  ]);
});

test('F6: the metrics cases and their exception to the ticket scope are written down (m-9, revisión F6 r1)', () => {
  const doc = readFileSync(join(root, 'docs', 'AISLAMIENTO.md'), 'utf8');
  const section = doc.split(/^## Métricas del equipo y balance mensual \(F6\)$/m)[1]?.split(/^## /m)[0] ?? '';
  assert.ok(section, 'Falta la sección «## Métricas del equipo y balance mensual (F6)» en docs/AISLAMIENTO.md');
  for (const item of [
    // The routes and their cases, as in the manifest.
    '`metrics/agents`',
    '`agent-metrics`',
    '`metrics/monthly`',
    '`monthly-metrics`',
    '`getMonthlyMetrics`',
    // Why these reads do not use the ticket scope, and who can never reach them.
    '`ticketAccessSql`',
    '`requireStaff`',
    // The snapshot of I-1 and the actor re-read in it.
    '`readInSnapshot`',
    '`snapshotAccess`',
    // The interface's lane, on an account switch.
    '`lib/request-lane.ts`',
  ])
    assert.ok(section.includes(item), `La sección F6 no registra: ${item}`);
  for (const [name, entry] of [
    ['metrics/agents', "workspace(['agent-metrics'])"],
    ['metrics/monthly', "workspace(['monthly-metrics'])"],
  ])
    assert.ok(
      readFileSync(join(root, 'scripts', 'tenant-isolation-manifest.ts'), 'utf8').includes(`'${name}': ${entry}`),
      `el manifiesto ya no dice ${name}: ${entry}; corrige docs/AISLAMIENTO.md`,
    );
});

test('F1: the areas, the user attributes and the confidentiality of the category are written down', () => {
  const doc = readFileSync(join(root, 'docs', 'AISLAMIENTO.md'), 'utf8');
  assert.match(doc, /declaran `ownerId` \(hoy 77,/);
  const section = doc.split(/^## Áreas, cargo y categoría de los usuarios \(F1\)$/m)[1]?.split(/^## /m)[0] ?? '';
  assert.ok(section, 'Falta la sección «## Áreas, cargo y categoría de los usuarios (F1)» en docs/AISLAMIENTO.md');
  for (const item of [
    '`memberAreas`',
    '`members_area_owner`',
    '`member-areas`',
    '`listMemberAreas`',
    '`listWorkspaceMembers`',
    '`userTier`',
    '`publicMember`',
    '`staffMember`',
    '`hasKeyDeep`',
    '`ticketResponse`',
    'FOR SHARE',
  ])
    assert.ok(section.includes(item), `La sección F1 no registra: ${item}`);
  const manifest = readFileSync(join(root, 'scripts', 'tenant-isolation-manifest.ts'), 'utf8');
  for (const entry of ["areas: workspace(['member-areas'])", "'areas/[id]': workspace(['member-areas'])"])
    assert.ok(manifest.includes(entry), `el manifiesto ya no dice ${entry}; corrige docs/AISLAMIENTO.md`);
});

test('F2: the priority from the category, its projection by role and its checks are written down', () => {
  const doc = readFileSync(join(root, 'docs', 'AISLAMIENTO.md'), 'utf8');
  const section = doc.split(/^## Prioridad derivada de la categoría \(F2\)$/m)[1]?.split(/^## /m)[0] ?? '';
  assert.ok(section, 'Falta la sección «## Prioridad derivada de la categoría (F2)» en docs/AISLAMIENTO.md');
  for (const item of [
    '`prioritySource`',
    '`requesterTier`',
    '`requesterJobTitle`',
    '`ticketKeysFor`',
    '`ticketResponseFor`',
    '`presentTicketResult`',
    '`storedTicketResult`',
    '`ticketEvents` no se purga',
    '`lockRequesterSnapshot`',
    'FOR SHARE',
    '`getConversationPage`',
    '`hasKeyDeep`',
    '`check-ticket-priority-database.mjs`',
    '`loweredPriority`',
    '`initialPriority`',
  ])
    assert.ok(section.includes(item), `La sección F2 no registra: ${item}`);
  // The known gap of F1 (the ticket PATCH answering RETURNING *) is closed by F2, not left as pending.
  const f1 = doc.split(/^## Áreas, cargo y categoría de los usuarios \(F1\)$/m)[1]?.split(/^## /m)[0] ?? '';
  assert.doesNotMatch(f1, /si F2 agrega una columna derivada de la categoría/);
});

test('F0c: what F0b leaves pending is written down, with an owner (I-6, revisión F0b r1)', () => {
  const doc = readFileSync(join(root, 'docs', 'AISLAMIENTO.md'), 'utf8');
  const section = doc.split(/^## F0c \(pendiente\)$/m)[1]?.split(/^## /m)[0] ?? '';
  assert.ok(section, 'Falta la sección «## F0c (pendiente)» en docs/AISLAMIENTO.md');
  assert.match(section, /\*\*Responsable:\*\* Jarvis \(coordinador\)/);
  for (const item of [
    'POST de tickets',
    'POST de mensajes',
    '/api/workspace',
    'findIntakeByKeyHash',
    'cursor',
    'daybook',
    'authUser',
    'Identidad compartida',
    'listContractDocuments',
    'inboundMailHealth',
    'm-1',
    'm-2',
    'm-4',
    'm-5',
    'm-7',
    // Menores de la revisión F0b r2.
    'm-8',
    'm-9',
    'm-10',
    'm-11',
    'm-12',
  ])
    assert.ok(section.includes(item), `F0c no registra: ${item}`);
});
