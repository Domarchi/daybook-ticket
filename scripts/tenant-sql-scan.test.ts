/**
 * F0b — Prueba 13 de la auditoría: ninguna sentencia SQL de lib/ ni de app/ (rutas, páginas y componentes de
 * servidor, .ts y .tsx) toca una tabla con "ownerId" sin filtrar por él (o sin pasar por ticketAccessSql/
 * ticketReadScope). Heurística en scripts/tenant-sql-scan.ts.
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

const PUSH_JOIN =
  'Cancela entregas push de una suscripción de la propia cuenta: la tabla destino (pushDeliveries d) se ata por d."subscriptionId"=s.id a una suscripción filtrada por s."ownerId" y s."memberId" del contexto, pero d no lleva filtro propio (I-2). Sin fuga mientras cada entrega tenga el ownerId de su suscripción (no hay clave foránea compuesta); agregar d."ownerId"=$4 queda para F0c.';
const PUSH_DELIVERIES_WITH_MAIL =
  'UPDATE "pushDeliveries" d SET status = \'cancelled\', "leaseUntil" = NULL, "updatedAt" = $1 FROM "pushSubscriptions" s, "mailOutbox" o';

const SQL_EXCEPTIONS_CEILING = 48;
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
    file: 'lib/invitations.ts',
    sql: 'SELECT "ownerId" FROM invitations WHERE "tokenHash"=$1',
    reason:
      'acceptInvitation: invitations."tokenHash" es único (db/auth-schema.ts) y es el hash del token de 64 hex; esta lectura es la que obtiene el ownerId, que aún no existe en el contexto.',
  },
  {
    file: 'lib/invitations.ts',
    sql: 'UPDATE invitations SET "acceptedAt"=$1,"acceptedUserId"=$2 WHERE "tokenHash"=$3',
    reason:
      'acceptInvitation: marca aceptada la misma invitación por su "tokenHash" único (db/auth-schema.ts), ya bloqueada con FOR UPDATE y comprobada contra el correo de la sesión.',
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
    file: 'app/page.tsx',
    sql: 'SELECT "organizationId" FROM members WHERE "userId"=$1 AND status=\'active\'',
    reason:
      'Portada / (componente de servidor, sin workspace en la URL): busca en qué workspaces está activa la identidad global de la sesión (userId de getDaybookUser) para redirigirla al suyo; solo lee organizationId, nunca contenido. Identidad global por diseño (I-4).',
  },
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
  // M-1 (auditoría): las 59 escrituras y relecturas por id sin "ownerId" se corrigieron en F0b y ya no están aquí.
  // — I-2 (revisión F0b r1): escrituras acotadas solo a través de otra tabla o de una subconsulta. Sin fuga hoy; la
  //   corrección en lib/ (filtro propio en la tabla destino) queda registrada para F0c en docs/AISLAMIENTO.md —
  { file: 'lib/push.ts', sql: PUSH_DELIVERIES_WITH_MAIL, reason: PUSH_JOIN },
  { file: 'lib/push-registration-compat.ts', sql: PUSH_DELIVERIES_WITH_MAIL, reason: PUSH_JOIN },
  {
    file: 'lib/push.ts',
    sql: 'UPDATE "pushDeliveries" d SET status = \'cancelled\', "leaseUntil" = NULL, "updatedAt" = $1 FROM "pushSubscriptions" s WHERE d."subscriptionId" = s.id',
    reason: PUSH_JOIN,
  },
  {
    file: 'lib/ticket-presence.ts',
    sql: 'DELETE FROM "ticketPresence" WHERE ctid IN (SELECT ctid FROM "ticketPresence" WHERE "ownerId"=$1',
    reason:
      'Limpieza acotada de presencias vencidas: el DELETE se ata por ctid a filas de la misma tabla que la subconsulta elige con el "ownerId" del contexto, en la misma sentencia. El DELETE no lleva filtro propio (I-2); agregar AND "ownerId"=$1 queda para F0c.',
  },
];

const root = join(import.meta.dirname, '..');
// Both schemas: db/auth-schema.ts declares `invitations`, which carries ownerId (I-1, revisión F0b r1).
const tables = ownerTables(
  readFileSync(join(root, 'db', 'schema.ts'), 'utf8'),
  readFileSync(join(root, 'db', 'auth-schema.ts'), 'utf8'),
);

function files(directory: string, accept: (name: string) => boolean): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...files(path, accept));
    else if (accept(entry.name)) found.push(relative(root, path).split(sep).join('/'));
  }
  return found.sort();
}
// I-4 (revisión F0b r1): every .ts/.tsx of lib/ and app/ (routes, pages, server components), without tests or .d.ts.
const sourceFile = (name: string) => /\.tsx?$/.test(name) && !/\.test\.tsx?$|\.d\.ts$/.test(name);
const sources = [...files(join(root, 'lib'), sourceFile), ...files(join(root, 'app'), sourceFile)];
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const scanAll = (override: Record<string, string> = {}): SqlFinding[] =>
  sources.flatMap(file => scanSource(file, override[file] ?? read(file), tables));

const problems = (override: Record<string, string> = {}) =>
  sqlExceptionProblems(scanAll(override), SQL_EXCEPTIONS, SQL_EXCEPTIONS_CEILING);

test('every SQL statement on a table with ownerId filters by it, or is a frozen exception', () => {
  assert.equal(SQL_EXCEPTIONS_CEILING, 48);
  assert.deepEqual(problems(), []);
});

test('the scan is not empty: it sees the schema tables and hundreds of real statements', () => {
  // memberAreas (F1, migration 0023) is a tenant table: every read and write of it must filter by "ownerId".
  for (const table of [
    'tickets',
    'messages',
    'attachments',
    'members',
    'customerCompanies',
    'controlCampaigns',
    'memberAreas',
  ])
    assert.ok(tables.has(table), table);
  // db/auth-schema.ts is read too: `invitations` carries ownerId (I-1 de la revisión F0b r1).
  assert.ok(tables.has('invitations'), 'invitations');
  // The only schema tables without ownerId (auditoría, sección 6) and the global identity tables stay out.
  for (const table of ['inboundMailJobFiles', 'userPreferences', 'authUser', 'authSession', 'twoFactor'])
    assert.ok(!tables.has(table), table);
  assert.ok(tables.size >= 70, `Tablas con ownerId: ${tables.size}`);
  assert.ok(sources.length >= 300 && sources.some(file => file.startsWith('app/api/')), `${sources.length}`);
  // I-4 (revisión F0b r1): every .ts/.tsx of app/ (pages and server components, not only app/api/**/route.ts) and
  // the .tsx of lib/; tests and declarations stay out.
  for (const file of ['app/page.tsx', 'app/layout.tsx', 'app/manifest.ts', 'app/api/tickets/route.ts'])
    assert.ok(sources.includes(file), file);
  assert.ok(sources.filter(file => file.startsWith('app/') && file.endsWith('.tsx')).length >= 50);
  assert.ok(!sources.some(file => /\.test\.tsx?$|\.d\.ts$/.test(file)));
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
    // Writes: the filter in the top-level WHERE, on the target's alias, its own name or unqualified.
    `tx.query('UPDATE tickets t SET status=$1 WHERE t.id=$2 AND t."ownerId"=$3', [s, id, o])`,
    `tx.query('UPDATE "ticketTasks" SET status=$1 WHERE id=$2 AND "ticketTasks"."ownerId"=$3', [s, id, o])`,
    `tx.query('UPDATE tickets SET "customerCompanyId"=(SELECT "customerCompanyId" FROM members WHERE id=$2 AND "ownerId"=$3) WHERE id=$1 AND "ownerId"=$3', [id, m, o])`,
    `tx.query('UPDATE "ticketTasks" k SET status=$2 FROM tickets t WHERE k."ownerId"=$1 AND t."ownerId"=k."ownerId" AND t.id=k."ticketId"', [o, s])`,
    `tx.query('DELETE FROM "ticketTasks" AS k USING tickets t WHERE k."ownerId"=$1 AND t.id=k."ticketId"', [o])`,
    `tx.query('UPDATE tickets SET status=$1 WHERE (id=$2 AND "ownerId"=$3)', [s, id, o])`,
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
    // I-2 (revisión F0b r1): the filter of a subquery in the SET is not the WHERE of the UPDATE.
    [
      `tx.query('UPDATE tickets SET "customerCompanyId"=(SELECT "customerCompanyId" FROM members WHERE id=$2 AND "ownerId"=$3) WHERE id=$1', [id, m, o])`,
      ['update tickets'],
    ],
    // I-2: nor is a filter inside a subquery of the WHERE, unqualified as it is.
    [
      `tx.query('UPDATE tickets SET status=$2 WHERE id IN (SELECT "ticketId" FROM messages WHERE "ownerId"=$1)', [o, s])`,
      ['update tickets'],
    ],
    // I-2: UPDATE … FROM other WHERE other."ownerId" scopes the other table, not the target.
    [
      `tx.query('UPDATE "ticketTasks" k SET status=$2 FROM tickets t WHERE t."ownerId"=$1 AND k."ticketId"=t.id', [o, s])`,
      ['update ticketTasks'],
    ],
    [
      `tx.query('UPDATE "ticketTasks" SET status=$2 FROM tickets WHERE tickets."ownerId"=$1 AND "ticketTasks"."ticketId"=tickets.id', [o, s])`,
      ['update ticketTasks'],
    ],
    [
      `tx.query('DELETE FROM "ticketTasks" k USING tickets t WHERE t."ownerId"=$1 AND k."ticketId"=t.id', [o])`,
      ['delete ticketTasks'],
    ],
    // I-3: one unscoped definition of a name anywhere in the file makes every \${name} unscoped (every, not some).
    [
      `const scope = ticketReadScope(access); const filters = [scope.sql]; const where = filters.join(' AND ');
       db().prepare(\`SELECT * FROM tickets t WHERE \${where}\`);
       function report() { const where = 'TRUE'; return db().prepare(\`SELECT count(*) FROM tickets t WHERE \${where}\`); }`,
      ['read tickets', 'read tickets'],
    ],
    [
      `const scope = ticketReadScope(access); db().prepare(\`SELECT * FROM tickets t WHERE \${scope.sql}\`);
       function report() { const scope = { sql: 'TRUE', values: [] }; return db().prepare(\`SELECT count(*) FROM tickets t WHERE \${scope.sql}\`); }`,
      ['read tickets', 'read tickets'],
    ],
    [
      `let where = '"ownerId"=$1'; if (all) where = flag ? 'TRUE' : 'FALSE';
       tx.query(\`SELECT * FROM tickets WHERE \${where}\`, values)`,
      ['read tickets'],
    ],
    [
      `const scope = ticketReadScope(access); scope.sql = 'TRUE';
       db().prepare(\`SELECT * FROM tickets t WHERE \${scope.sql}\`)`,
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
    // Dashboard 1: «Prioridad alta» of the Resumen without its scope.
    [
      'lib/ticket-search.ts',
      'FROM tickets t WHERE ${scope.sql} AND t.status NOT IN ${FINISHED_SQL} AND t.priority IN',
      'FROM tickets t WHERE t.status NOT IN ${FINISHED_SQL} AND t.priority IN',
      /^SQL sin "ownerId" \(read tickets\) en lib\/ticket-search\.ts:\d+: SELECT ⟦0⟧ FROM tickets t WHERE t\.status NOT IN ⟦1⟧ AND t\.priority IN/,
    ],
    // I-2: the filter moved into a subquery of the WHERE no longer binds the row being updated.
    [
      'lib/workspaces.ts',
      `WHERE "workspaceId"=$1 AND "ownerId"=$2',`,
      `WHERE "workspaceId"=$1 AND id IN (SELECT id FROM "workspaceProfiles" WHERE "ownerId"=$2)',`,
      /^SQL sin "ownerId" \(update workspaceProfiles\) en lib\/workspaces\.ts:\d+: UPDATE "workspaceProfiles" SET "brandName"/,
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

test('a server component that queries a table with ownerId without the filter fails (app/**/*.tsx)', () => {
  // I-4: a new panel written as a server component in app/ is scanned like lib/.
  const file = 'app/page.tsx';
  const extra = `${read(file)}
export async function OpenTickets() {
  const rows = await getDatabase().prepare('SELECT count(*)::int AS total FROM tickets WHERE status=$1').bind('open').all();
  return <p>{rows.results.length}</p>;
}`;
  assert.deepEqual(problems({ [file]: extra }), [
    `SQL sin "ownerId" (read tickets) en ${file}:${extra.split('\n').length - 2}: SELECT count(*)::int AS total FROM tickets WHERE status=$1`,
  ]);
});

test('a new function that redefines where as TRUE fails, also in a file where where is already scoped', () => {
  // I-3 (revisión F0b r1): lib/ticket-search.ts already defines `where = filters.join(' AND ')` from scope.sql.
  const file = 'lib/ticket-search.ts';
  const extra = `${read(file)}
export async function unscopedReport() {
  const where = 'TRUE';
  return db().prepare(\`SELECT t.department, count(*)::int AS total FROM tickets t WHERE \${where} GROUP BY 1\`).all();
}`;
  const found = problems({ [file]: extra });
  // The new statement, and the two that use the scoped \`where\` of getTicketPage: the name is no longer trustworthy.
  assert.equal(found.length, 3, found.join('\n'));
  for (const problem of found)
    assert.match(problem, /^SQL sin "ownerId" \(read tickets\) en lib\/ticket-search\.ts:\d+: /);
  assert.ok(found.some(problem => problem.includes(`:${extra.split('\n').length - 1}: SELECT t.department, count(*)`)));
});

test('the exception list is exact and its ceiling can only go down', () => {
  const findings = scanAll();
  // A fixed statement leaves a stale entry; the list must shrink and the ceiling must go down with it.
  const fixed = findings.filter(item => item.file !== 'lib/member-erasure.ts');
  assert.deepEqual(sqlExceptionProblems(fixed, SQL_EXCEPTIONS, SQL_EXCEPTIONS_CEILING), [
    'Excepción que ya no ocurre (quítala y baja el tope): lib/member-erasure.ts SELECT 1 FROM members WHERE "userId"=$1 (1 de más)',
  ]);
  const shrunk = SQL_EXCEPTIONS.filter(item => item.file !== 'lib/member-erasure.ts');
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
