/**
 * F0b — Prueba 13 de la auditoría: ninguna sentencia SQL de lib/ ni de app/api toca una tabla con "ownerId" sin
 * filtrar por él (o sin pasar por ticketAccessSql/ticketReadScope). Heurística en scripts/tenant-sql-scan.ts.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import {
  countStatements,
  ownerTables,
  placeholderProblems,
  scanSource,
  sqlExceptionProblems,
  type SqlException,
  type SqlFinding,
} from './tenant-sql-scan';

// Motivos compartidos de la lista congelada.
const M1 =
  'M-1 (auditoría): escritura por id tras un SELECT … FOR UPDATE acotado por "ownerId" en la misma transacción; hoy no es explotable, pero un refactor del SELECT la volvería explotable.';
const M1_READ = 'M-1 (auditoría): relectura por id de una fila ya verificada con "ownerId" en la misma transacción.';
const OPERATION =
  'operations."operationId" es una clave global de idempotencia (B-1): se lee por ella y el código compara ownerId, memberId, kind y requestHash antes de devolver nada; si no coinciden responde 409.';
const IDENTITY =
  'Identidad global (authUser), sin workspace en la URL: recorre las membresías de un userId de la sesión o del hook de Better Auth por diseño (auditoría y MFA de esa persona); no devuelve contenido de un workspace.';
const PLATFORM_JOB =
  'Tarea interna con secreto Bearer: elige qué workspaces activos atender y luego pasa a cada tarea su propio ownerId; solo lee ownerId y estado.';
const OPERATOR =
  'Consola del operador de plataforma (requireOperator con MFA): metadatos, estados y conteos por workspace por diseño, nunca contenido (lib/workspaces.ts).';
const PROVIDER =
  'Clave global del proveedor de correo (providerId o id del evento firmado): la fila se busca por ella y el código compara su ownerId con el de la ruta o la salida antes de actuar.';

const SQL_EXCEPTIONS_CEILING = 100;
/**
 * Lista CONGELADA (mismo patrón que FROZEN de tenant-isolation.test.ts). Cada entrada: archivo, comienzo de la
 * sentencia normalizada (espacios colapsados; `⟦n⟧` es un `${…}`), cuántas sentencias empiezan así y el motivo.
 * Una consulta nueva sin "ownerId" no está aquí y hace fallar la prueba. El tope debe igualar la suma de `count` y
 * solo puede bajar: al corregir una sentencia, quítala y baja el tope. Subirlo exige al revisor de seguridad.
 */
const SQL_EXCEPTIONS: SqlException[] = [
  // — Por diseño: el ámbito aún no existe o es otro —
  {
    file: 'lib/access.ts',
    sql: 'SELECT id, "ownerId" FROM organizations WHERE id = $1',
    reason:
      'resolveWorkspaceAccess: resuelve el workspace (y su ownerId) desde el id de la URL; la membresía se valida después contra ese ownerId.',
  },
  {
    file: 'lib/access-requests.ts',
    sql: 'SELECT "ownerId", "organizationId", mode, "connectedBy" FROM "accessRequestIntake" WHERE "keyHash"=$1',
    reason: 'Clave del formulario (tenant-key): el hash de la clave es lo que fija el ownerId; no hay otro ámbito.',
  },
  {
    file: 'lib/brand-identity.ts',
    sql: 'SELECT o.id,o."ownerId",o.name,s.data FROM organizations o LEFT JOIN settings s ON s."ownerId"=o."ownerId" WHERE ⟦0⟧=$1',
    reason:
      'Marca pública de /login (docs/AISLAMIENTO.md): busca el espacio por ownerId de una invitación vigente o por el id saneado de return_to; solo identidad pública.',
  },
  {
    file: 'lib/control-access.ts',
    sql: 'SELECT m.*, true AS "hasAccount" FROM members m WHERE m.id=$1',
    reason:
      'Cuenta fija del Centro de control (DAYBOOK_CONTROL_MEMBER_ID, ruta firmada HMAC): su ownerId pasa a ser el contexto; no hay otro ámbito previo.',
  },
  {
    file: 'lib/invitations.ts',
    sql: 'SELECT m.id,m.email,m.name,m."ownerId",m."organizationId"',
    reason: 'Invitación por hash de token de 64 hex: el token es lo que fija el workspace (página de ingreso).',
  },
  {
    file: 'lib/invitations.ts',
    sql: 'SELECT i.*,m.email,m."organizationId",m.status,m."userId" FROM invitations i',
    reason:
      'acceptInvitation: la invitación se busca por hash de token (que fija ownerId) y se exige el correo de la sesión.',
  },
  {
    file: 'lib/inbound-email.ts',
    sql: 'SELECT m.* FROM members m JOIN organizations o ON o.id=m."organizationId"',
    reason:
      'Correo entrante: dirección firmada por HMAC que cubre ownerId y miembro; validInboundRoute la verifica con el ownerId leído (lib/inbound-email.ts resolveInboundEnvelope).',
  },
  {
    file: 'lib/inbound-email.ts',
    sql: 'SELECT m.*, o."ticketId" AS "sourceTicketId"',
    reason:
      'Correo entrante (respuesta): dirección firmada por HMAC que cubre ownerId; validInboundRoute la verifica con el ownerId leído.',
  },
  { file: 'lib/inbound-email.ts', sql: 'SELECT status,"reasonCode","ownerId"', reason: PROVIDER },
  { file: 'lib/inbound-email-imports.ts', sql: 'SELECT a.*,f."providerAttachmentId"', reason: PROVIDER },
  {
    file: 'lib/inbound-email-jobs.ts',
    sql: 'SELECT * FROM "inboundMailJobs" WHERE "providerId"=$1',
    reason: PROVIDER,
  },
  {
    file: 'lib/inbound-email-jobs.ts',
    sql: 'SELECT status FROM "inboundMailReceipts" WHERE "providerId"=$1',
    reason: PROVIDER,
  },
  {
    file: 'lib/mail-delivery.ts',
    sql: 'WITH expired AS (SELECT id FROM "mailDeliveryEvents" WHERE "outboxId" IS NULL',
    reason:
      'Webhook de entrega: limpia recibos huérfanos, que aún no tienen ownerId (llegaron antes que su correo); no devuelve nada.',
  },
  {
    file: 'lib/mail-delivery.ts',
    sql: 'UPDATE "mailDeliveryEvents" SET "outboxId" = $1, "ownerId" = $2 WHERE "providerId" = $3 AND "outboxId" IS NULL AND "ownerId" IS NULL',
    reason:
      'Webhook de entrega: adopta recibos huérfanos (ownerId IS NULL) para el correo que el proveedor aceptó con ese providerId; es justamente la fila sin dueño.',
  },
  {
    file: 'lib/mail-delivery.ts',
    sql: 'SELECT "payloadHash" FROM "mailDeliveryEvents" WHERE id = $1',
    reason: PROVIDER,
  },
  {
    file: 'lib/mail-delivery.ts',
    sql: 'SELECT id, "ownerId", "providerId", "payloadJson", environment FROM "mailOutbox" WHERE',
    count: 2,
    reason: PROVIDER,
  },
  {
    file: 'lib/automation-transactions.ts',
    sql: 'SELECT * FROM operations WHERE "operationId"=$1',
    reason: OPERATION,
  },
  { file: 'lib/knowledge.ts', sql: 'SELECT * FROM operations WHERE "operationId"=$1', reason: OPERATION },
  { file: 'lib/service-context.ts', sql: 'SELECT * FROM operations WHERE "operationId"=$1', reason: OPERATION },
  { file: 'lib/ticket-mutations.ts', sql: 'SELECT * FROM operations WHERE "operationId"=$1', reason: OPERATION },
  {
    file: 'lib/inbound-email-jobs.ts',
    sql: 'SELECT "ownerId","memberId",kind,"requestHash" FROM operations WHERE "operationId"=$1',
    reason: OPERATION,
  },
  { file: 'lib/daybook-auth.ts', sql: 'INSERT INTO "securityAudit"', count: 3, reason: IDENTITY },
  { file: 'lib/daybook-auth.ts', sql: 'SELECT id,"ownerId" FROM members WHERE "userId"=$1', reason: IDENTITY },
  { file: 'lib/daybook-auth.ts', sql: 'SELECT "ownerId" FROM members WHERE "userId"=$1', reason: IDENTITY },
  {
    file: 'lib/daybook-auth.ts',
    sql: 'SELECT m.id FROM members m JOIN "securityPolicies" p ON p."ownerId"=m."ownerId" WHERE m."userId"=$1',
    reason: IDENTITY,
  },
  {
    file: 'lib/member-erasure.ts',
    sql: 'SELECT 1 FROM members WHERE "userId"=$1',
    reason:
      'Derecho al olvido: comprueba si la identidad global conserva otra membresía antes de borrarla (M-4); solo existe o no.',
  },
  { file: 'lib/workspaces.ts', sql: 'SELECT o.id,o.name,m.role,m.id AS "memberId"', reason: IDENTITY },
  {
    file: 'app/api/account/push/route.ts',
    sql: 'UPDATE "pushSubscriptions" s SET active=false',
    reason: `Cierre de sesión global (manifiesto account/push). ${IDENTITY}`,
  },
  {
    file: 'app/api/account/push/route.ts',
    sql: 'UPDATE "pushDeliveries" d SET status=\'cancelled\'',
    reason: `Cierre de sesión global (manifiesto account/push). ${IDENTITY}`,
  },
  {
    file: 'lib/workspaces.ts',
    sql: 'SELECT * FROM "workspaceProfiles" WHERE "workspaceId"=$1',
    reason:
      'readCommercialWorkspace: workspaceId es organizations.id, la clave del propio espacio; se llama con access.organizationId o con el id de la URL antes de validar la membresía.',
  },
  {
    file: 'lib/workspaces.ts',
    sql: 'SELECT * FROM "workspaceProfiles" WHERE "workspaceId"=$1 FOR UPDATE',
    reason: OPERATOR,
  },
  {
    file: 'lib/workspaces.ts',
    sql: 'SELECT "ownerId" FROM "workspaceProfiles" WHERE "workspaceId"=$1',
    reason: OPERATOR,
  },
  { file: 'lib/workspaces.ts', sql: 'SELECT p."workspaceId",p.state,p."brandName"', reason: OPERATOR },
  { file: 'lib/workspaces.ts', sql: 'SELECT p.state,p."limitsJson"', reason: OPERATOR },
  { file: 'lib/workspaces.ts', sql: 'SELECT o."ownerId",o.id FROM organizations o', reason: PLATFORM_JOB },
  {
    file: 'lib/service-context-reminders.ts',
    sql: 'SELECT s."ownerId" FROM "serviceContextNotificationSettings"',
    reason: PLATFORM_JOB,
  },
  {
    file: 'app/api/internal/automation-tick/route.ts',
    sql: 'SELECT s."ownerId" FROM "automationSettings"',
    reason: PLATFORM_JOB,
  },
  {
    file: 'lib/automatic-backup.ts',
    sql: 'SELECT m.* FROM members m JOIN organizations o ON o.id=m."organizationId" AND o."ownerId"=m."ownerId" WHERE o.id=\'daybook\'',
    reason: `Respaldo automático de la plataforma: toma como actor al propietario del espacio daybook. ${PLATFORM_JOB}`,
  },

  // — M-1: se corrigen en la pieza 3 de F0b —
  { file: 'lib/access-requests.ts', sql: 'UPDATE "accessRequests" SET ', count: 7, reason: M1 },
  { file: 'lib/attachments.ts', sql: 'UPDATE attachments SET ', count: 9, reason: M1 },
  { file: 'lib/automatic-backup.ts', sql: 'UPDATE "automaticBackupRuns" SET ', count: 2, reason: M1 },
  { file: 'lib/automation-transactions.ts', sql: 'UPDATE operations SET ', reason: M1 },
  { file: 'lib/automation.ts', sql: 'UPDATE "automationRules" SET ', reason: M1 },
  { file: 'lib/automation.ts', sql: 'UPDATE "taskTemplates" SET ', reason: M1 },
  { file: 'lib/automation.ts', sql: 'UPDATE "automationEvents" SET ', count: 5, reason: M1 },
  { file: 'lib/client-equipment.ts', sql: 'SELECT * FROM "customerAssets" WHERE id=$1', reason: M1_READ },
  { file: 'lib/client-equipment.ts', sql: 'UPDATE "customerAssets" SET ', reason: M1 },
  { file: 'lib/control-accounts.ts', sql: 'UPDATE members SET ', reason: M1 },
  { file: 'lib/control-campaigns.ts', sql: 'UPDATE "controlCampaigns" SET ', count: 2, reason: M1 },
  { file: 'lib/equipment-inventory.ts', sql: 'UPDATE "customerAssets" SET ', count: 2, reason: M1 },
  { file: 'lib/fulfillment.ts', sql: 'UPDATE "customerAssets" SET ', reason: M1 },
  { file: 'lib/inbound-email-imports.ts', sql: 'UPDATE attachments SET ', reason: M1 },
  { file: 'lib/inbound-email-jobs.ts', sql: 'WITH ', count: 2, reason: M1 },
  { file: 'lib/inbound-email-jobs.ts', sql: 'UPDATE "inboundMailJobs" SET ', count: 2, reason: M1 },
  { file: 'lib/invitations.ts', sql: 'UPDATE members SET ', reason: M1 },
  { file: 'lib/knowledge.ts', sql: 'UPDATE operations SET ', reason: M1 },
  { file: 'lib/knowledge.ts', sql: 'UPDATE "knowledgeArticleReviews" SET ', reason: M1 },
  { file: 'lib/own-equipment.ts', sql: 'UPDATE "customerAssets" SET ', reason: M1 },
  { file: 'lib/push.ts', sql: 'UPDATE "pushSubscriptions" SET ', reason: M1 },
  { file: 'lib/service-context.ts', sql: 'UPDATE operations SET ', reason: M1 },
  { file: 'lib/ticket-mutations.ts', sql: 'UPDATE operations SET ', reason: M1 },
  { file: 'lib/ticket-relations.ts', sql: 'UPDATE "ticketRelations" SET ', reason: M1 },
  { file: 'lib/work-organization.ts', sql: 'UPDATE "workOrganizationCatalog" SET ', reason: M1 },
  { file: 'lib/work-organization.ts', sql: 'SELECT ⟦0⟧ FROM "ticketTasks" t', count: 3, reason: M1_READ },
  { file: 'lib/work-organization.ts', sql: 'UPDATE tickets SET ', count: 2, reason: M1 },
  { file: 'lib/work-organization.ts', sql: 'UPDATE "ticketTasks" SET ', reason: M1 },
  { file: 'lib/work-organization.ts', sql: 'SELECT id FROM "savedTicketViews" WHERE "memberId"=$1', reason: M1_READ },
  { file: 'lib/workspaces.ts', sql: 'UPDATE "workspaceProfiles" SET ', count: 2, reason: M1 },
  { file: 'lib/workspaces.ts', sql: 'UPDATE members SET ', count: 2, reason: M1 },
];

const root = join(import.meta.dirname, '..');
const tables = ownerTables(readFileSync(join(root, 'db', 'schema.ts'), 'utf8'));

function files(directory: string, accept: (name: string) => boolean): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...files(path, accept));
    else if (accept(entry.name)) found.push(relative(root, path).split(sep).join('/'));
  }
  return found.sort();
}
const sources = [
  ...files(join(root, 'lib'), name => name.endsWith('.ts') && !name.endsWith('.test.ts')),
  ...files(join(root, 'app', 'api'), name => name === 'route.ts'),
];
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const scanAll = (override: Record<string, string> = {}): SqlFinding[] =>
  sources.flatMap(file => scanSource(file, override[file] ?? read(file), tables));

const problems = (override: Record<string, string> = {}) =>
  sqlExceptionProblems(scanAll(override), SQL_EXCEPTIONS, SQL_EXCEPTIONS_CEILING);

test('every SQL statement on a table with ownerId filters by it, or is a frozen exception', () => {
  assert.equal(SQL_EXCEPTIONS_CEILING, 100);
  assert.deepEqual(problems(), []);
});

test('the scan is not empty: it sees the schema tables and hundreds of real statements', () => {
  for (const table of ['tickets', 'messages', 'attachments', 'members', 'customerCompanies', 'controlCampaigns'])
    assert.ok(tables.has(table), table);
  // The only schema tables without ownerId (auditoría, sección 6) and the global identity tables stay out.
  for (const table of ['inboundMailJobFiles', 'userPreferences', 'authUser']) assert.ok(!tables.has(table), table);
  assert.ok(tables.size >= 70, `Tablas con ownerId: ${tables.size}`);
  assert.ok(sources.length >= 300 && sources.some(file => file.startsWith('app/api/')), `${sources.length}`);
  const statements = sources.reduce((sum, file) => sum + countStatements(read(file)), 0);
  assert.ok(statements >= 800, `Sentencias analizadas: ${statements}`);
});

test('every statement binds exactly as many values as it has $n placeholders', () => {
  const results = sources.map(file => placeholderProblems(file, read(file)));
  assert.deepEqual(
    results.flatMap(result => result.problems),
    [],
  );
  const checked = results.reduce((sum, result) => sum + result.checked, 0);
  assert.ok(checked >= 500, `Sentencias con valores comprobados: ${checked}`);
  // The check bites: a statement with an extra $3 and two values, and one with a value too many.
  const bad = `tx.query('UPDATE tickets SET status=$1 WHERE id=$2 AND "ownerId"=$3', [status, id]);
db.prepare('SELECT 1 FROM tickets WHERE id=$1').bind(id, ownerId);`;
  assert.equal(placeholderProblems('lib/x.ts', bad).problems.length, 2);
});

// The heuristic, on small sources (scripts/tenant-sql-scan.ts documents it).
const scan = (source: string) => scanSource('lib/x.ts', source, tables).map(item => `${item.kind} ${item.table}`);

test('the heuristic accepts ownerId, organizationId and recognised scopes, and rejects the rest', () => {
  const accepted = [
    `tx.query('SELECT * FROM tickets WHERE id=$1 AND "ownerId"=$2', [id, ownerId])`,
    `tx.query('SELECT * FROM tickets t WHERE t."ownerId" = ANY($1::text[])', [owners])`,
    `tx.query('SELECT id FROM members WHERE "organizationId"=$1 AND email=$2', [organizationId, email])`,
    `tx.query(\`UPDATE tickets SET \${keys} WHERE id=$\${n + 1} AND "ownerId"=$\${n + 2}\`, values)`,
    `const scope = ticketReadScope(access);
     db().prepare(\`SELECT count(*) FROM tickets t WHERE \${scope.sql}\`)`,
    `import { ticketReadScope as scopeFor } from './ticket-read-scope';
     const scope = scopeFor(access); const filters = [scope.sql]; const where = filters.join(' AND ');
     db().prepare(\`SELECT * FROM tickets t WHERE \${where}\`)`,
    `const where = '"ownerId"=$1 AND kind=$2';
     tx.query(\`SELECT * FROM "workOrganizationCatalog" WHERE \${where}\`, values)`,
    `tx.query('INSERT INTO tickets ("ownerId",subject) VALUES ($1,$2)', [ownerId, subject])`,
    `tx.query('SELECT * FROM "authUser" WHERE id=$1', [id])`,
    `// tx.query('UPDATE tickets SET status=$1 WHERE id=$2', [a, b]) en un comentario no cuenta`,
  ];
  for (const source of accepted) assert.deepEqual(scan(source), [], source);
  const rejected: [string, string[]][] = [
    [`tx.query('UPDATE attachments SET status=$1 WHERE id=$2', [status, id])`, ['update attachments']],
    [`tx.query('DELETE FROM "ticketTasks" WHERE id=$1', [id])`, ['delete ticketTasks']],
    [`tx.query('SELECT category, count(*) FROM tickets GROUP BY category')`, ['read tickets']],
    // A join only "ties" ownerIds together: no tenant is chosen.
    [
      `tx.query('SELECT * FROM messages m JOIN tickets t ON t."ownerId"=m."ownerId" WHERE m.id=$1', [id])`,
      ['read messages'],
    ],
    // A filter that excludes one tenant is not a filter by tenant.
    [`tx.query('SELECT * FROM tickets WHERE "ownerId"<>$1', [ownerId])`, ['read tickets']],
    // The SELECT of the CTE is scoped, but the UPDATE it feeds is not.
    [
      `tx.query('WITH c AS (SELECT id FROM tickets WHERE "ownerId"=$1) UPDATE tickets SET status=$2 FROM c WHERE tickets.id=c.id', [o, s])`,
      ['update tickets'],
    ],
    // An UPDATE inside a CTE is checked on its own WHERE, even if the outer SELECT is scoped.
    [
      `tx.query('WITH u AS (UPDATE "ticketTasks" SET status=$2 WHERE id=$1 RETURNING id) SELECT * FROM tickets WHERE "ownerId"=$3', [id, s, o])`,
      ['update ticketTasks'],
    ],
    // A conditional filter inside \${…} is opaque: it may be empty.
    [`tx.query(\`SELECT * FROM tickets WHERE id=$1 \${strict ? 'AND "ownerId"=$2' : ''}\`, values)`, ['read tickets']],
    // \`.sql\` of something that is not a recognised scope does not count.
    [
      `const scope = myOwnFilter(access); db().prepare(\`SELECT * FROM tickets t WHERE \${scope.sql}\`)`,
      ['read tickets'],
    ],
  ];
  for (const [source, expected] of rejected) assert.deepEqual(scan(source), expected, source);
});

// Mutations: applied in memory to the real files (nothing is written to disk).
function mutated(file: string, needle: string, replacement: string): Record<string, string> {
  const source = read(file);
  assert.ok(source.includes(needle), `${file} ya no contiene: ${needle}`);
  return { [file]: source.replace(needle, replacement) };
}

test('removing a real ownerId filter makes the check fail with that statement', () => {
  const cases: [string, string, string, RegExp][] = [
    [
      'lib/attachments.ts',
      `'SELECT * FROM attachments WHERE id=$1 AND "ownerId"=$2 AND "memberId"=$3 FOR UPDATE'`,
      `'SELECT * FROM attachments WHERE id=$1 AND "memberId"=$3 FOR UPDATE'`,
      /^SQL sin "ownerId" \(read attachments\) en lib\/attachments\.ts:\d+: SELECT \* FROM attachments WHERE id=\$1 AND "memberId"/,
    ],
    [
      'lib/workspaces.ts',
      `WHERE "workspaceId"=$1 AND "ownerId"=$2',`,
      `WHERE "workspaceId"=$1',`,
      /^SQL sin "ownerId" \(update workspaceProfiles\) en lib\/workspaces\.ts:\d+: UPDATE "workspaceProfiles" SET "brandName"/,
    ],
    [
      'lib/ticket-search.ts',
      'FROM tickets t WHERE ${scope.sql}`',
      'FROM tickets t WHERE TRUE`',
      /^SQL sin "ownerId" \(read tickets\) en lib\/ticket-search\.ts:\d+: /,
    ],
  ];
  for (const [file, needle, replacement, expected] of cases) {
    const found = problems(mutated(file, needle, replacement));
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], expected);
  }
});

test('a new report that forgets the filter fails, even in a new file', () => {
  const file = 'lib/agent-metrics.ts';
  const extra = `${read(file)}
export async function matrix(tx: PoolClient) {
  return tx.query('SELECT t.department, t.priority, count(*) FROM tickets t GROUP BY 1, 2');
}`;
  assert.deepEqual(problems({ [file]: extra }), [
    `SQL sin "ownerId" (read tickets) en ${file}:${extra.split('\n').length - 1}: SELECT t.department, t.priority, count(*) FROM tickets t GROUP BY 1, 2`,
  ]);
});

test('the exception list is exact and its ceiling can only go down', () => {
  const findings = scanAll();
  // A fixed statement leaves a stale entry; the list must shrink and the ceiling must go down with it.
  const fixed = findings.filter(item => !(item.file === 'lib/push.ts' && item.kind === 'update'));
  assert.deepEqual(sqlExceptionProblems(fixed, SQL_EXCEPTIONS, SQL_EXCEPTIONS_CEILING), [
    'Excepción que ya no ocurre (quítala y baja el tope): lib/push.ts UPDATE "pushSubscriptions" SET  (1 de más)',
  ]);
  const shrunk = SQL_EXCEPTIONS.filter(item => item.file !== 'lib/push.ts');
  assert.deepEqual(sqlExceptionProblems(fixed, shrunk, SQL_EXCEPTIONS_CEILING), [
    `El tope de excepciones tiene holgura: baja el tope a ${SQL_EXCEPTIONS_CEILING - 1}`,
  ]);
  assert.deepEqual(sqlExceptionProblems(fixed, shrunk, SQL_EXCEPTIONS_CEILING - 1), []);
  // Growing the list above the ceiling fails, and an entry needs a real reason.
  const grown = [...SQL_EXCEPTIONS, { file: 'lib/x.ts', sql: 'SELECT', reason: 'x' }];
  assert.deepEqual(sqlExceptionProblems(findings, grown, SQL_EXCEPTIONS_CEILING), [
    `Las excepciones crecieron por encima del tope: ${SQL_EXCEPTIONS_CEILING + 1} > ${SQL_EXCEPTIONS_CEILING}`,
    'Excepción sin motivo suficiente: lib/x.ts SELECT',
    'Excepción que ya no ocurre (quítala y baja el tope): lib/x.ts SELECT (1 de más)',
  ]);
});
