import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';
/** SERIAL: fictitious QA owner -> encrypted archive -> empty FK-checked schema -> exact recovery. */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { symmetricEncrypt } from 'better-auth/crypto';
import { Database } from '../db/database.ts';
import {
  BACKUP_TABLES,
  PRE_AREAS_BACKUP_TABLES,
  RELIABILITY_BACKUP_TABLES,
  ADDED_BACKUP_COLUMNS,
  canonicalBackupRows,
  decryptBackup,
  encryptBackup,
  sha256,
  validateBackup,
} from '../lib/backup-format.ts';
import { createWorkspaceBackup, restoreWorkspaceBackup, backupRestoreStorage } from '../lib/workspace-backup.ts';
import { hashInvite, readInvitation } from '../lib/invitations.ts';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { companyReportSchema } from '../lib/knowledge-model.ts';
import { knowledgeReportFixture } from './knowledge-report-fixture.ts';

const url = new URL(process.env.DATABASE_URL),
  ci = process.env.CI === 'true' && process.env.DAYBOOK_RECOVERY_CI === '1';
const realStorage = process.argv.slice(2).includes('--real-qa-storage');
const expectedFiles = BACKUP_TABLES.includes('serviceContracts') ? 3 : 2;
const expectedTickets = BACKUP_TABLES.includes('automationRules') ? 2 : 1;
assert.ok(process.argv.slice(2).every(value => value === '--real-qa-storage'));
assert.ok(!ci || !realStorage, 'The CI drill never uses an external file store.');
if (ci) {
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.port, '5432');
  assert.equal(url.pathname, '/daybook_backup_ci');
  assert.equal(url.username, 'daybook_backup_ci');
} else {
  assert.equal(process.env.DAYBOOK_QA_ALLOW_TEST_DATABASE, '1');
  assert.equal(url.hostname, 'ep-falling-water-bbfa4ijl-pooler.c-15.us-east-1.aws.neon.tech');
  assert.equal(url.pathname, '/daybook_ticket');
}
assert.ok(
  !process.env.RESEND_API_KEY &&
    !process.env.RESEND_INBOUND_API_KEY &&
    !process.env.DAYBOOK_EMAIL_FROM &&
    !process.env.VAPID_PRIVATE_KEY,
);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 }),
  database = new Database(pool);
if (ci) await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle-postgres' });
const ownerId = `qa-backup-${randomUUID()}`,
  organizationId = ownerId,
  now = new Date().toISOString();
const owner = randomUUID(),
  client = randomUUID(),
  company = randomUUID(),
  area = randomUUID(),
  authIds = [randomUUID(), randomUUID()];
const invited = randomUUID(),
  invitationToken = randomBytes(32).toString('hex');
const temporaryAccountColumns = [
  'accessToken',
  'refreshToken',
  'idToken',
  'accessTokenExpiresAt',
  'refreshTokenExpiresAt',
];
const bearerCredentials = {
  accessToken: 'qa-not-a-real-access-token',
  refreshToken: 'qa-not-a-real-refresh-token',
  idToken: 'qa-not-a-real-id-token',
  accessTokenExpiresAt: '2099-01-01 00:00:00+00',
  refreshTokenExpiresAt: '2099-01-01 00:00:00+00',
};
const schema = `daybook_restore_qa_${randomBytes(8).toString('hex')}`,
  failedSchema = `daybook_restore_qa_${randomBytes(8).toString('hex')}`,
  // F1: a copy taken before migration 0023 (no memberAreas, no category, job title or area) restores here.
  preAreasSchema = `daybook_restore_qa_${randomBytes(8).toString('hex')}`,
  // F2: a copy taken after 0023 and before 0024 (no priority source, requester snapshot or outcome priorities).
  prePrioritySchema = `daybook_restore_qa_${randomBytes(8).toString('hex')}`;
/** F2 (0024): the columns of a ticket that migration 0024 added, as the source fixture sets them. */
const PRIORITY_COLUMNS = [
  'prioritySource',
  'requesterTier',
  'requesterJobTitle',
  'requesterAreaId',
  'requesterAreaName',
];
const pickPriority = row => Object.fromEntries(['priority', ...PRIORITY_COLUMNS].map(column => [column, row[column]]));
const PRIORITY_FIXTURE = areaId => ({
  priority: 'normal',
  prioritySource: 'manual',
  requesterTier: 'high',
  requesterJobTitle: 'Cargo ficticio QA',
  requesterAreaId: areaId,
  requesterAreaName: 'Área ficticia QA',
});
/** What a ticket restored from a copy without those columns has: the defaults of 0024, the priority it had. */
const PRIORITY_DEFAULTS = {
  priority: 'normal',
  prioritySource: 'default',
  requesterTier: null,
  requesterJobTitle: null,
  requesterAreaId: null,
  requesterAreaName: null,
};
/** A copy of `backup` as written before 0024: without those columns in tickets and ticketSlaOutcomes. */
function withoutPriorityColumns(backup) {
  for (const [name, omitted] of [
    ['tickets', PRIORITY_COLUMNS],
    ['ticketSlaOutcomes', ['initialPriority', 'finalPriority']],
  ]) {
    const table = backup.tables.find(item => item.name === name);
    assert.ok(table, name);
    assert.ok(
      omitted.every(column => (ADDED_BACKUP_COLUMNS[name] ?? []).includes(column)),
      `${name}: ${omitted.join(', ')} figuran en ADDED_BACKUP_COLUMNS`,
    );
    table.columns = table.columns.filter(column => !omitted.includes(column));
    table.rows = table.rows.map(row => Object.fromEntries(table.columns.map(column => [column, row[column]])));
    table.sha256 = sha256(canonicalBackupRows(table.rows));
  }
  return backup;
}
const fileMap = new Map(),
  restoredFiles = new Map();
let knowledgeFixture;
const fakeStorage = map => ({
  environment: 'qa',
  async read(pathname) {
    const bytes = map.get(pathname);
    return bytes
      ? {
          size: bytes.length,
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
        }
      : null;
  },
  async write(pathname, bytes) {
    assert.match(pathname, /^daybook\/qa\/restore\//);
    map.set(pathname, Buffer.from(bytes));
  },
  async remove(pathname) {
    map.delete(pathname);
  },
});
const sourceStorage = fakeStorage(fileMap),
  realPaths = [];
const baseTarget = realStorage ? backupRestoreStorage() : fakeStorage(restoredFiles);
assert.equal(baseTarget.environment, 'qa');
const targetStorage = {
  ...baseTarget,
  async write(pathname, bytes, type) {
    if (realStorage) realPaths.push(pathname);
    await baseTarget.write(pathname, bytes, type);
  },
};
const access = {
  ownerId,
  organizationId,
  userId: authIds[0],
  role: 'owner',
  member: {
    id: owner,
    name: 'Propietario ficticio',
    email: `${owner}@example.test`,
    role: 'owner',
    status: 'active',
    hasAccount: true,
    customerCompanyId: null,
    companyAccess: 'own',
    createdAt: now,
    updatedAt: now,
  },
};
// LIKE INCLUDING ALL does not copy triggers. Exercise the immutable migration's
// actual quota logic, with every relation bound to our isolated destination.
const quotaMigration = BACKUP_TABLES.includes('workspaceProfiles')
  ? await readFile(new URL('../drizzle-postgres/0013_workspaces.sql', import.meta.url), 'utf8')
  : null;
if (quotaMigration)
  assert.equal(sha256(quotaMigration), '19a3cefe6a40c0d3be54acd7ad3e093b4e49ce46538b2abf0cfe0da69297dd0b');
function isolatedQuotaStatements(destination) {
  assert.match(destination, /^daybook_restore_qa_[a-f0-9]{16}$/);
  if (!quotaMigration) return [];
  const original = quotaMigration.match(/CREATE FUNCTION "daybook_workspace_quota"\(\)[\s\S]+?END; \$\$;/)?.[0];
  assert.ok(original, 'The pinned quota function must exist.');
  const prefix = `"${destination}".`;
  const relation = /\b(FROM|UPDATE) ("workspaceProfiles"|"mailOutbox"|members|tickets|messages|attachments)(?=\s)/g;
  const qualified = original
    .replace('CREATE FUNCTION "daybook_workspace_quota"()', `CREATE FUNCTION ${prefix}"daybook_workspace_quota"()`)
    .replace('"workspaceProfiles"%ROWTYPE', `${prefix}"workspaceProfiles"%ROWTYPE`)
    .replace(relation, (_, operation, table) => `${operation} ${prefix}${table}`);
  assert.equal(qualified.replaceAll(prefix, ''), original, 'Isolation changes qualification only, never quota logic.');
  assert.ok(!relation.test(qualified), 'All quota table reads and writes must be schema-qualified.');
  assert.ok(qualified.includes(`${prefix}"workspaceProfiles"%ROWTYPE`));
  const triggers = [...quotaMigration.matchAll(/CREATE TRIGGER "workspace_quota_[^"]+"[^;]+;/g)].map(([statement]) => {
    const scoped = statement
      .replace(/\bON (members|tickets|messages|attachments|"mailOutbox")(?= FOR)/, (_, table) => `ON ${prefix}${table}`)
      .replace('EXECUTE FUNCTION "daybook_workspace_quota"()', `EXECUTE FUNCTION ${prefix}"daybook_workspace_quota"()`);
    assert.equal(scoped.replaceAll(prefix, ''), statement);
    assert.ok(scoped.includes(`ON ${prefix}`) && scoped.includes(`EXECUTE FUNCTION ${prefix}`));
    return scoped;
  });
  assert.equal(triggers.length, 5);
  return [qualified, ...triggers];
}
async function cloneEmpty(destination) {
  const quotaStatements = isolatedQuotaStatements(destination);
  await database.transaction(async tx => {
    await tx.query(`CREATE SCHEMA "${destination}"`);
    for (const table of BACKUP_TABLES)
      await tx.query(`CREATE TABLE "${destination}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
    // Retrieve fully qualified FK definitions, then remap every reference to the isolated clone.
    await tx.query('SET LOCAL search_path=pg_catalog');
    const foreignKeys = async tables =>
      (
        await tx.query(
          `SELECT r.relname AS table_name,c.conname,f.relname AS referenced,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace JOIN pg_class f ON f.oid=c.confrelid WHERE n.nspname='public' AND r.relname=ANY($1::text[]) AND c.contype='f'`,
          [tables],
        )
      ).rows;
    // F1 put memberAreas in the backup format (m-6, Strange operador 0023): no backup table may reference a table
    // outside it any more.
    const referenced = [
      ...new Set((await foreignKeys(BACKUP_TABLES)).map(row => row.referenced).filter(t => !BACKUP_TABLES.includes(t))),
    ];
    assert.deepEqual(
      referenced,
      [],
      `Backup tables reference tables outside the backup format: ${referenced.join(', ')}`,
    );
    const constraints = await foreignKeys(BACKUP_TABLES);
    for (const constraint of constraints)
      await tx.query(
        `ALTER TABLE "${destination}"."${constraint.table_name}" ADD CONSTRAINT "${constraint.conname}" ${constraint.definition.replaceAll('REFERENCES public.', `REFERENCES "${destination}".`)}`,
      );
    for (const statement of quotaStatements) await tx.query(statement);
    if (quotaStatements.length)
      assert.equal(
        (
          await tx.query(
            `SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid WHERE n.nspname=$1 AND p.pronamespace=n.oid AND NOT t.tgisinternal AND t.tgname LIKE 'workspace_quota_%'`,
            [destination],
          )
        ).rows[0].n,
        5,
      );
  });
}
async function destinationFingerprints(destination) {
  assert.match(destination, /^daybook_restore_qa_[a-f0-9]{16}$/);
  const fingerprints = [];
  for (const table of BACKUP_TABLES) {
    // PostgreSQL JSON preserves timestamp microseconds, unlike pg's Date parser.
    const rows = (await pool.query(`SELECT to_jsonb(item) AS row FROM "${destination}"."${table}" item`)).rows.map(
      result => result.row,
    );
    fingerprints.push({ table, rows: rows.length, sha256: sha256(canonicalBackupRows(rows)) });
  }
  return fingerprints;
}
async function assertTemporaryCredentialsNotRestored(destination) {
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM "${destination}".invitations`)).rows[0].n, 0);
  const destinationDatabase = {
    prepare(sql) {
      return database.prepare(
        sql.replace(
          'FROM invitations i JOIN members m',
          `FROM "${destination}".invitations i JOIN "${destination}".members m`,
        ),
      );
    },
  };
  assert.equal(
    await readInvitation(destinationDatabase, invitationToken),
    null,
    'The original valid invitation cannot activate an account in the recovered workspace.',
  );
  const member = (await pool.query(`SELECT status,"userId" FROM "${destination}".members WHERE id=$1`, [invited]))
    .rows[0];
  assert.deepEqual(
    member,
    { status: 'invited', userId: null },
    'Invited members remain available for a new invitation.',
  );
  const accounts = (await pool.query(`SELECT * FROM "${destination}"."authAccount"`)).rows;
  assert.equal(accounts.length, authIds.length);
  for (const account of accounts) {
    assert.equal(account.password, 'QA-NOT-A-REAL-CREDENTIAL');
    assert.equal(account.providerId, 'credential');
    assert.equal(account.accountId, account.userId);
    for (const column of temporaryAccountColumns)
      assert.equal(account[column], null, `${column} must not become a recovered credential.`);
  }
}
try {
  for (let i = 0; i < authIds.length; i++) {
    await pool.query(
      'INSERT INTO "authUser" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,\'Cuenta ficticia QA\',$2,true,$3,$3)',
      [authIds[i], `${authIds[i]}@example.test`, '2026-11-05T04:00:00.123456Z'],
    );
    await pool.query(
      'INSERT INTO "authAccount" (id,"accountId","providerId","userId",password,"accessToken","refreshToken","idToken","accessTokenExpiresAt","refreshTokenExpiresAt","createdAt","updatedAt") VALUES ($1,$2,\'credential\',$2,\'QA-NOT-A-REAL-CREDENTIAL\',$3,$4,$5,$6,$7,$8,$8)',
      [randomUUID(), authIds[i], ...temporaryAccountColumns.map(column => bearerCredentials[column]), now],
    );
  }
  await pool.query(
    'INSERT INTO organizations (id,"ownerId",name,"createdAt") VALUES ($1,$1,\'Respaldo ficticio QA\',$2)',
    [ownerId, now],
  );
  await seedQaWorkspaceProfiles(pool, [ownerId], now);
  await pool.query(
    'INSERT INTO "customerCompanies" (id,"organizationId","ownerId",name,"createdAt","updatedAt") VALUES ($1,$2,$2,\'Empresa ficticia QA\',$3,$3)',
    [company, ownerId, now],
  );
  for (const [id, userId, role] of [
    [owner, authIds[0], 'owner'],
    [client, authIds[1], 'client'],
  ])
    await pool.query(
      'INSERT INTO members (id,"organizationId","ownerId","userId",email,name,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt") VALUES ($1,$2,$2,$3,$4,\'Cuenta ficticia QA\',$5,\'active\',$6,\'own\',$7,$7)',
      [id, ownerId, userId, `${id}@example.test`, role, role === 'client' ? company : null, now],
    );
  await pool.query(
    'INSERT INTO members (id,"organizationId","ownerId",email,name,role,status,"createdAt","updatedAt") VALUES ($1,$2,$2,$3,\'Invitación ficticia QA\',\'client\',\'invited\',$4,$4)',
    [invited, ownerId, `${invited}@example.test`, now],
  );
  // F1 (0023): an area and the client's category, job title and area. The area must be restored before the member
  // (composite foreign key members(areaId, ownerId) → memberAreas(id, ownerId)).
  await pool.query(
    'INSERT INTO "memberAreas" (id,"ownerId",name,archived,version,"createdAt","updatedAt") VALUES ($1,$2,\'Área ficticia QA\',false,0,$3,$3)',
    [area, ownerId, now],
  );
  await pool.query(
    'UPDATE members SET "userTier"=\'high\',"jobTitle"=\'Cargo ficticio QA\',"areaId"=$1 WHERE id=$2 AND "ownerId"=$3',
    [area, client, ownerId],
  );
  await pool.query(
    'INSERT INTO invitations ("memberId","ownerId","tokenHash","expiresAt","createdAt") VALUES ($1,$2,$3,$4,$5)',
    [invited, ownerId, await hashInvite(invitationToken), new Date(Date.now() + 72 * 3600000).toISOString(), now],
  );
  assert.equal(
    (await readInvitation(database, invitationToken))?.id,
    invited,
    'The source fixture has a valid invitation before export.',
  );
  const ticket = (
    await pool.query(
      'INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,assignee,"assigneeMemberId",status,priority,"createdAt","updatedAt","dueAt") VALUES ($1,$2,\'QA recuperación\',\'Cliente ficticio\',$3,$4,$5,\'Soporte\',\'Propietario ficticio\',$6,\'open\',\'normal\',$7,$7,$7) RETURNING id',
      [ownerId, randomUUID(), `${client}@example.test`, client, company, owner, now],
    )
  ).rows[0].id;
  // F2 (0024): the source of the priority and the snapshot of the requester on the ticket, and a measured resolution
  // with the priority of the creation and the one in force when it was solved.
  await pool.query(
    `UPDATE tickets SET priority='normal',"prioritySource"='manual',"requesterTier"='high',"requesterJobTitle"='Cargo ficticio QA',
       "requesterAreaId"=$1,"requesterAreaName"='Área ficticia QA' WHERE id=$2 AND "ownerId"=$3`,
    [area, ticket, ownerId],
  );
  await pool.query(
    `INSERT INTO "ticketSlaOutcomes" (id,"ownerId","ticketId","actorMemberId","startedAt","dueAt","resolvedAt","customerCompanyId","policySnapshot","initialPriority","finalPriority")
     VALUES ($1,$2,$3,$4,$5,$5,$5,$6,NULL,'high','normal')`,
    [randomUUID(), ownerId, ticket, owner, now, company],
  );
  for (const [kind, authorId, role] of [
    ['request', client, 'client'],
    ['note', owner, 'owner'],
  ]) {
    const messageId = (
      await pool.query(
        'INSERT INTO messages ("ownerId","ticketId",author,"authorMemberId","authorRole",body,"bodyFormat",kind,"createdAt") VALUES ($1,$2,\'Cuenta ficticia QA\',$3,$4,$5,\'markdown\',$6,$7) RETURNING id',
        [
          ownerId,
          ticket,
          authorId,
          role,
          kind === 'note' ? 'Nota **privada** ficticia' : 'Solicitud **pública** ficticia',
          kind,
          now,
        ],
      )
    ).rows[0].id;
    const id = randomUUID(),
      pathname = `qa-backup-fixture/${id}.txt`,
      bytes = Buffer.from(`Archivo ${kind} ficticio para recuperación`);
    fileMap.set(pathname, bytes);
    await pool.query(
      'INSERT INTO attachments (id,"ownerId","memberId","draftId","ticketId","messageId",kind,pathname,name,"contentType",size,status,"expiresAt","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,\'qa-fixture.txt\',\'text/plain\',$9,\'attached\',$10,$10,$10)',
      [id, ownerId, authorId, randomUUID(), ticket, messageId, kind, pathname, bytes.length, now],
    );
  }
  const quoteRows = (
    await pool.query('SELECT id,kind FROM messages WHERE "ownerId"=$1 AND "ticketId"=$2', [ownerId, ticket])
  ).rows;
  const requestId = quoteRows.find(row => row.kind === 'request').id,
    noteId = quoteRows.find(row => row.kind === 'note').id;
  await pool.query('UPDATE messages SET "replyToMessageId"=$1 WHERE id=$2 AND "ownerId"=$3', [
    requestId,
    noteId,
    ownerId,
  ]);
  await pool.query('INSERT INTO "ticketFollowers" ("ownerId","ticketId","memberId","createdAt") VALUES ($1,$2,$3,$4)', [
    ownerId,
    ticket,
    owner,
    now,
  ]);
  await pool.query(
    'INSERT INTO "evolutionFeatures" ("ownerId","featuresJson",version,"updatedAt") VALUES ($1,$2,1,$3)',
    [
      ownerId,
      JSON.stringify({
        collaboration: true,
        ...(BACKUP_TABLES.includes('knowledgeArticlePublications') ? { knowledge: true } : {}),
      }),
      now,
    ],
  );
  await pool.query('INSERT INTO "userPreferences" ("userId",theme,"updatedAt") VALUES ($1,\'dark\',$2)', [
    authIds[0],
    now,
  ]);
  if (BACKUP_TABLES.includes('workOrganizationCatalog')) {
    const tag = randomUUID(),
      definition = JSON.stringify({ name: 'Recuperación ficticia', color: 'gold' });
    await pool.query(
      'INSERT INTO "workOrganizationCatalog" (id,"ownerId",kind,name,"definitionJson",version,archived,"createdAt","updatedAt") VALUES ($1,$2,\'tag\',\'Recuperación ficticia\',$3,0,false,$4,$4)',
      [tag, ownerId, definition, now],
    );
    await pool.query(
      'INSERT INTO "workOrganizationRevisions" ("catalogId",version,"ownerId","definitionJson","createdAt") VALUES ($1,0,$2,$3,$4)',
      [tag, ownerId, definition, now],
    );
    await pool.query(
      'INSERT INTO "ticketOrganization" ("ticketId","ownerId","metadataJson","tagIdsJson","waitReason",version,"updatedAt") VALUES ($1,$2,$3,$4,\'Esperando revisión ficticia\',0,$5)',
      [ticket, ownerId, JSON.stringify({ requestType: null, form: null, values: {} }), JSON.stringify([tag]), now],
    );
    await pool.query(
      'INSERT INTO "ticketTasks" (id,"ownerId","ticketId","createdByMemberId","operationId","requestHash",title,status,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,\'Tarea ficticia recuperable\',\'open\',$7,$7)',
      [randomUUID(), ownerId, ticket, owner, randomUUID(), sha256('qa-task'), now],
    );
    await pool.query(
      'INSERT INTO "savedTicketViews" (id,"ownerId","memberId",name,"filtersJson",version,"createdAt","updatedAt") VALUES ($1,$2,$3,\'Vista ficticia\',$4,0,$5,$5)',
      [randomUUID(), ownerId, owner, JSON.stringify({ queue: 'mine', q: 'recuperación' }), now],
    );
  }
  if (BACKUP_TABLES.includes('serviceContracts')) {
    const site = randomUUID(),
      asset = randomUUID(),
      contract = randomUUID(),
      document = randomUUID();
    await pool.query(
      'INSERT INTO "companyProfiles" ("companyId","ownerId","legalName","createdAt","updatedAt") VALUES ($1,$2,\'Empresa ficticia recuperable\',$3,$3)',
      [company, ownerId, now],
    );
    await pool.query(
      'INSERT INTO "companySites" (id,"ownerId","companyId",name,"createdAt","updatedAt") VALUES ($1,$2,$3,\'Sede ficticia\',$4,$4)',
      [site, ownerId, company, now],
    );
    await pool.query(
      'INSERT INTO "customerAssets" (id,"ownerId","companyId",name,"siteId","responsibleMemberId","warrantyUntil","reminderBaselineAt","createdAt","updatedAt") VALUES ($1,$2,$3,\'Equipo ficticio recuperable\',$4,$5,\'2027-12-31\',$6,$6,$6)',
      [asset, ownerId, company, site, owner, now],
    );
    await pool.query(
      'INSERT INTO "serviceContracts" (id,"ownerId","companyId",name,"startsOn","endsOn","responsibleMemberId","reminderBaselineAt","createdAt","updatedAt") VALUES ($1,$2,$3,\'Contrato ficticio recuperable\',\'2026-01-01\',\'2027-12-31\',$4,$5,$5,$5)',
      [contract, ownerId, company, owner, now],
    );
    await pool.query(
      'INSERT INTO "ticketServiceContext" ("ticketId","ownerId",version,"updatedAt") VALUES ($1,$2,1,$3)',
      [ticket, ownerId, now],
    );
    await pool.query(
      'INSERT INTO "ticketAssetLinks" ("ticketId","assetId","ownerId","createdAt","createdBy") VALUES ($1,$2,$3,$4,$5)',
      [ticket, asset, ownerId, now, owner],
    );
    await pool.query(
      'INSERT INTO "ticketContractLinks" ("ticketId","contractId","ownerId","createdAt","createdBy") VALUES ($1,$2,$3,$4,$5)',
      [ticket, contract, ownerId, now, owner],
    );
    await pool.query(
      'INSERT INTO "serviceContextNotificationSettings" ("ownerId",enabled,"activatedAt",version,"updatedAt") VALUES ($1,true,$2,1,$2)',
      [ownerId, now],
    );
    await pool.query(
      'INSERT INTO "serviceContextJobHealth" ("ownerId","leaseToken","leaseUntil") VALUES ($1,\'qa-nonportable-lease\',$2)',
      [ownerId, now],
    );
    const pathname = `qa-backup-fixture/${document}.txt`,
      bytes = Buffer.from('Documento contractual privado ficticio.');
    fileMap.set(pathname, bytes);
    await pool.query(
      'INSERT INTO attachments (id,"ownerId","memberId","draftId","contractId",kind,pathname,name,"contentType",size,status,"expiresAt","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,\'contract\',$6,\'qa-contract.txt\',\'text/plain\',$7,\'attached\',$8,$8,$8)',
      [document, ownerId, owner, randomUUID(), contract, pathname, bytes.length, now],
    );
  }
  if (BACKUP_TABLES.includes('automationRules')) {
    const template = randomUUID(),
      rule = randomUUID(),
      queued = randomUUID(),
      done = randomUUID(),
      version = randomUUID();
    const second = (
      await pool.query(
        'INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,status,priority,"createdAt","updatedAt","dueAt") VALUES ($1,$2,\'QA caso principal\',\'Cliente ficticio\',$3,$4,$5,\'Soporte\',\'open\',\'normal\',$6,$6,$6) RETURNING id',
        [ownerId, randomUUID(), `${client}@example.test`, client, company, now],
      )
    ).rows[0].id;
    const conditions = {
        events: ['ticket_created'],
        customerCompanyId: null,
        departments: [],
        priorities: [],
        statuses: ['open', 'pending'],
        requestTypeIds: [],
        allTagIds: [],
      },
      actions = { addTagIds: [], department: 'Soporte', assignMemberIds: [], taskTemplateIds: [template] },
      snapshot = {
        id: rule,
        name: 'Regla ficticia recuperable',
        enabled: true,
        position: 0,
        conditions,
        actions,
        version: 0,
        archived: false,
        enabledAt: now,
        updatedByMemberId: owner,
        referencesHash: sha256('qa-references'),
        createdAt: now,
        updatedAt: now,
      };
    await pool.query(
      'INSERT INTO "automationSettings" ("ownerId",enabled,"activatedAt",version,"updatedAt") VALUES ($1,true,$2,1,$2)',
      [ownerId, now],
    );
    await pool.query(
      'INSERT INTO "taskTemplates" (id,"ownerId",name,"itemsJson","updatedByMemberId","createdAt","updatedAt") VALUES ($1,$2,\'Plantilla ficticia recuperable\',$3,$4,$5,$5)',
      [
        template,
        ownerId,
        JSON.stringify([{ title: 'Paso interno recuperable', assigneeMemberId: owner, dueAfterHours: 4 }]),
        owner,
        now,
      ],
    );
    await pool.query(
      'INSERT INTO "automationRules" (id,"ownerId",name,"conditionsJson","actionsJson","referencesHash",enabled,"enabledAt","updatedByMemberId","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,true,$7,$8,$7,$7)',
      [
        rule,
        ownerId,
        snapshot.name,
        JSON.stringify(conditions),
        JSON.stringify(actions),
        snapshot.referencesHash,
        now,
        owner,
      ],
    );
    await pool.query(
      'INSERT INTO "automationRuleVersions" (id,"ownerId","ruleId",version,"snapshotJson","changedByMemberId","createdAt") VALUES ($1,$2,$3,0,$4,$5,$6)',
      [version, ownerId, rule, JSON.stringify(snapshot), owner, now],
    );
    for (const [id, status] of [
      [queued, 'queued'],
      [done, 'done'],
    ])
      await pool.query(
        'INSERT INTO "automationEvents" (id,"ownerId","ticketId","operationKey","eventKind","actorMemberId","requestHash","activationVersion",status,"nextAttemptAt","createdAt","updatedAt") VALUES ($1,$2,$3,$4,\'ticket_created\',$5,$6,1,$7,$8,$8,$8)',
        [id, ownerId, ticket, `qa-recovery:${id}`, client, sha256(id), status, now],
      );
    await pool.query(
      'INSERT INTO "automationExecutions" (id,"ownerId","eventId","ticketId","ruleId","ruleKey","ruleVersion","ruleName",status,"summaryJson","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$5,0,$6,\'applied\',$7,$8,$8)',
      [
        randomUUID(),
        ownerId,
        done,
        ticket,
        rule,
        snapshot.name,
        JSON.stringify({ summary: ['Historial ficticio conservado'] }),
        now,
      ],
    );
    await pool.query(
      'INSERT INTO "automationJobHealth" ("ownerId","lastStartedAt","lastSucceededAt","processedEvents","updatedAt") VALUES ($1,$2,$2,1,$2)',
      [ownerId, now],
    );
    await pool.query(
      'INSERT INTO "ticketRelations" (id,"ownerId","sourceTicketId","targetTicketId",kind,"createdByMemberId","operationId","requestHash","createdAt","updatedAt") VALUES ($1,$2,$3,$4,\'duplicate\',$5,$6,$7,$8,$8)',
      [randomUUID(), ownerId, ticket, second, owner, randomUUID(), sha256('qa-relation'), now],
    );
  }
  if (BACKUP_TABLES.includes('knowledgeArticlePublications')) {
    const approvedRevision = randomUUID(),
      draftRevision = randomUUID(),
      publication = randomUUID(),
      review = randomUUID();
    const article = (
      await pool.query(
        'INSERT INTO articles ("ownerId",title,category,body,version,"contentRevision","reviewState",archived,"createdAt","updatedAt") VALUES ($1,\'Guía ficticia en preparación\',\'Recuperación QA\',\'Borrador privado posterior a la publicación.\',3,2,\'draft\',false,$2,$2) RETURNING id',
        [ownerId, now],
      )
    ).rows[0].id;
    for (const [id, revision, title, body] of [
      [approvedRevision, 1, 'Guía ficticia aprobada', 'Versión aprobada y compartida con la empresa ficticia.'],
      [draftRevision, 2, 'Guía ficticia en preparación', 'Borrador privado posterior a la publicación.'],
    ])
      await pool.query(
        'INSERT INTO "knowledgeArticleRevisions" (id,"ownerId","articleId",revision,title,category,body,"changeNote",origin,"createdByMemberId","createdAt") VALUES ($1,$2,$3,$4,$5,\'Recuperación QA\',$6,\'Historial ficticio recuperable\',\'edit\',$7,$8)',
        [id, ownerId, article, revision, title, body, owner, now],
      );
    await pool.query(
      'INSERT INTO "knowledgeArticleReviews" (id,"ownerId","articleId","revisionId",status,note,"requestedByMemberId","reviewerMemberId","requestedAt","decidedAt") VALUES ($1,$2,$3,$4,\'approved\',\'Aprobación ficticia conservada\',$5,$5,$6,$6)',
      [review, ownerId, article, approvedRevision, owner, now],
    );
    await pool.query(
      'INSERT INTO "knowledgeArticlePublications" (id,"ownerId","articleId","revisionId","companyId",active,"publishedByMemberId","createdAt") VALUES ($1,$2,$3,$4,$5,true,$6,$7)',
      [publication, ownerId, article, approvedRevision, company, owner, now],
    );
    await pool.query(
      'INSERT INTO "knowledgeEvents" (id,"ownerId","articleId","actorMemberId",action,"detailJson","createdAt") VALUES ($1,$2,$3,$4,\'published\',$5,$6)',
      [
        randomUUID(),
        ownerId,
        article,
        owner,
        JSON.stringify({ revisionId: approvedRevision, companyIds: [company] }),
        now,
      ],
    );
    const monthly = knowledgeReportFixture();
    monthly.id = randomUUID();
    monthly.companyId = company;
    monthly.createdByMemberId = owner;
    monthly.createdAt = now;
    monthly.report.companyId = company;
    monthly.report.period.companyId = company;
    monthly.report.generatedAt = now;
    const payloadJson = JSON.stringify(companyReportSchema.parse(monthly.report)),
      payloadHash = sha256(payloadJson);
    await pool.query(
      'INSERT INTO "companyMonthlyReports" (id,"ownerId","companyId",month,"payloadJson","payloadHash","createdByMemberId","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [monthly.id, ownerId, company, monthly.month, payloadJson, payloadHash, owner, now],
    );
    knowledgeFixture = {
      article,
      approvedRevision,
      draftRevision,
      publication,
      review,
      monthlyId: monthly.id,
      payloadJson,
      payloadHash,
    };
  }
  const queuedId = randomUUID(),
    processingId = randomUUID();
  for (const [id, status] of [
    [queuedId, 'queued'],
    [processingId, 'processing'],
  ])
    await pool.query(
      'INSERT INTO "mailOutbox" (id,"ownerId","eventKey",event,"recipientMemberId","ticketId",status,attempts,"payloadJson","createdAt","updatedAt") VALUES ($1,$2,$1,\'ticket_created\',$3,$4,$5,1,$6,$7,$7)',
      [id, ownerId, owner, ticket, status, JSON.stringify({ fixture: 'frozen-qa-payload' }), now],
    );
  await pool.query(
    'INSERT INTO "notificationSettings" ("ownerId","alertsActivatedAt","remindersEnabled","remindersActivatedAt") VALUES ($1,$2,true,$2)',
    [ownerId, now],
  );
  if (quotaMigration) {
    assert.equal(
      BACKUP_TABLES.at(-1),
      'workspaceProfiles',
      'Recover existing rows before restoring their admission limits.',
    );
    assert.equal(
      (await pool.query('SELECT count(*)::int AS n FROM tickets WHERE "ownerId"=$1', [ownerId])).rows[0].n,
      2,
    );
    const changed = await pool.query(
      'UPDATE "workspaceProfiles" SET "limitsJson"=jsonb_set("limitsJson"::jsonb,\'{ticketsMonthly}\',\'1\'::jsonb)::text WHERE "ownerId"=$1 RETURNING "limitsJson"',
      [ownerId],
    );
    assert.equal(changed.rowCount, 1);
    assert.equal(JSON.parse(changed.rows[0].limitsJson).ticketsMonthly, 1);
  }
  const archive = await createWorkspaceBackup(access, database, sourceStorage);
  if (quotaMigration)
    assert.equal(
      JSON.parse(archive.tables.find(table => table.name === 'workspaceProfiles').rows[0].limitsJson).ticketsMonthly,
      1,
    );
  if (BACKUP_TABLES.includes('ticketTasks'))
    assert.equal(
      archive.tables.find(table => table.name === 'ticketTasks').rows[0].title,
      'Tarea ficticia recuperable',
    );
  assert.equal(archive.tables.find(table => table.name === 'userPreferences').rows[0].theme, 'dark');
  // F1: the archive carries the area catalog and each person's category, job title and area.
  assert.deepEqual(
    archive.tables.find(table => table.name === 'memberAreas').rows.map(row => [row.id, row.name, row.archived]),
    [[area, 'Área ficticia QA', false]],
  );
  assert.deepEqual(
    (({ userTier, jobTitle, areaId }) => ({ userTier, jobTitle, areaId }))(
      archive.tables.find(table => table.name === 'members').rows.find(row => row.id === client),
    ),
    { userTier: 'high', jobTitle: 'Cargo ficticio QA', areaId: area },
  );
  // F2: and each ticket's priority source and requester snapshot, and the priorities of each measured resolution.
  assert.deepEqual(
    archive.tables
      .find(table => table.name === 'tickets')
      .rows.filter(row => row.subject === 'QA recuperación')
      .map(row => pickPriority(row)),
    [PRIORITY_FIXTURE(area)],
  );
  assert.deepEqual(
    archive.tables
      .find(table => table.name === 'ticketSlaOutcomes')
      .rows.map(row => [row.initialPriority, row.finalPriority]),
    [['high', 'normal']],
  );
  assert.equal(archive.tables.find(table => table.name === 'ticketFollowers').rows.length, 1);
  if (knowledgeFixture) {
    assert.equal(archive.tables.find(table => table.name === 'knowledgeArticleRevisions').rows.length, 2);
    for (const table of [
      'knowledgeArticleReviews',
      'knowledgeArticlePublications',
      'knowledgeEvents',
      'companyMonthlyReports',
    ])
      assert.equal(archive.tables.find(item => item.name === table).rows.length, 1);
    assert.equal(
      archive.tables.find(table => table.name === 'companyMonthlyReports').rows[0].payloadHash,
      knowledgeFixture.payloadHash,
    );
  }
  assert.equal(
    archive.tables.find(table => table.name === 'messages').rows.find(row => row.kind === 'note').replyToMessageId,
    requestId,
  );
  assert.equal(archive.files.length, expectedFiles);
  assert.equal(archive.tables.find(table => table.name === 'messages').rows.length, 2);
  assert.match(archive.tables.find(table => table.name === 'authUser').rows[0].createdAt, /123456/);
  assert.ok(
    archive.tables
      .find(table => table.name === 'authAccount')
      .rows.every(row => row.password === 'QA-NOT-A-REAL-CREDENTIAL'),
  );
  assert.ok(
    archive.tables
      .find(table => table.name === 'authAccount')
      .rows.every(row => temporaryAccountColumns.every(column => row[column] === null)),
  );
  assert.equal(
    archive.tables.find(table => table.name === 'invitations').rows.length,
    0,
    'Temporary invitation credentials never enter a new archive.',
  );
  assert.equal(
    (await readInvitation(database, invitationToken))?.id,
    invited,
    'Export never revokes the source invitation.',
  );
  await assert.rejects(
    createWorkspaceBackup({ ...access, role: 'admin' }, database, sourceStorage),
    error => error.status === 403,
  );
  // MFA lives only in this in-memory manifest and isolated recovery schemas. No public audit/factor rows are inserted.
  const fixtureAuthSecret = 'fictitious-original-authentication-secret-for-recovery-only';
  if (BACKUP_TABLES.includes('twoFactor')) {
    const auth = archive.tables.find(table => table.name === 'authUser').rows.find(row => row.id === authIds[0]);
    assert.ok(auth);
    auth.twoFactorEnabled = true;
    const factor = {
      id: randomUUID(),
      userId: authIds[0],
      secret: await symmetricEncrypt({ key: fixtureAuthSecret, data: 'fictitious-random-totp-secret-32' }),
      backupCodes: await symmetricEncrypt({
        key: fixtureAuthSecret,
        data: JSON.stringify(['qa-recovery-code-one', 'qa-recovery-code-two']),
      }),
      verified: true,
      failedVerificationCount: 0,
      lockedUntil: null,
    };
    const seeds = {
      twoFactor: factor,
      securityProfiles: { userId: authIds[0], recoveryAcknowledgedAt: now, updatedAt: now },
      securityPolicies: { ownerId, requireStaffMfa: true, activatedAt: now, version: 1, updatedAt: now },
      securityAudit: {
        id: randomUUID(),
        ownerId,
        actorMemberId: owner,
        actorUserId: authIds[0],
        actorName: 'Propietario ficticio',
        action: 'policy_enabled',
        targetId: null,
        createdAt: now,
      },
    };
    for (const [name, row] of Object.entries(seeds)) {
      const table = archive.tables.find(table => table.name === name);
      assert.ok(table);
      table.rows = [Object.fromEntries(table.columns.map(column => [column, row[column] ?? null]))];
    }
    const features = archive.tables.find(table => table.name === 'evolutionFeatures');
    if (features?.rows[0])
      features.rows[0].featuresJson = JSON.stringify({ ...JSON.parse(features.rows[0].featuresJson), security: true });
    for (const table of archive.tables) table.sha256 = sha256(canonicalBackupRows(table.rows));
  }
  const encrypted = encryptBackup(archive, 'qa-only-recovery-password'),
    recovered = decryptBackup(encrypted, 'qa-only-recovery-password');
  assert.deepEqual(recovered, archive);
  await cloneEmpty(schema);
  await cloneEmpty(failedSchema);
  if (BACKUP_TABLES.includes('twoFactor')) {
    const unavailable = {
        async transaction() {
          assert.fail('An invalid original key must fail before SQL.');
        },
      },
      noFiles = {
        ...fakeStorage(new Map()),
        async write() {
          assert.fail('An invalid original key must fail before file writes.');
        },
      };
    await assert.rejects(
      restoreWorkspaceBackup(recovered, unavailable, noFiles, { environment: 'qa', schema, authSecret: '' }),
      /original authentication secret is required/,
    );
    await assert.rejects(
      restoreWorkspaceBackup(recovered, unavailable, noFiles, {
        environment: 'qa',
        schema,
        authSecret: 'wrong-fictitious-key',
      }),
      /cannot verify/,
    );
  }
  const result = await restoreWorkspaceBackup(recovered, database, targetStorage, {
    environment: 'qa',
    schema,
    authSecret: fixtureAuthSecret,
  });
  if (BACKUP_TABLES.includes('twoFactor')) {
    assert.equal(
      (await pool.query(`SELECT "twoFactorEnabled" FROM "${schema}"."authUser" WHERE id=$1`, [authIds[0]])).rows[0]
        .twoFactorEnabled,
      true,
    );
    assert.equal(
      (await pool.query(`SELECT "requireStaffMfa" FROM "${schema}"."securityPolicies" WHERE "ownerId"=$1`, [ownerId]))
        .rows[0].requireStaffMfa,
      true,
    );
    assert.equal(
      (
        await pool.query(`SELECT "recoveryAcknowledgedAt" FROM "${schema}"."securityProfiles" WHERE "userId"=$1`, [
          authIds[0],
        ])
      ).rows[0].recoveryAcknowledgedAt,
      now,
    );
    assert.equal(
      (await pool.query(`SELECT verified FROM "${schema}"."twoFactor" WHERE "userId"=$1`, [authIds[0]])).rows[0]
        .verified,
      true,
    );
    assert.equal(
      (await pool.query(`SELECT count(*)::int AS n FROM "${schema}"."securityAudit" WHERE action='policy_enabled'`))
        .rows[0].n,
      1,
    );
    assert.equal(
      JSON.parse((await pool.query(`SELECT "featuresJson" FROM "${schema}"."evolutionFeatures"`)).rows[0].featuresJson)
        .security,
      true,
    );
  }
  assert.equal(result.restored, true);
  assert.equal(result.fingerprints.length, BACKUP_TABLES.length);
  assert.deepEqual(
    (await pool.query(`SELECT "userTier","jobTitle","areaId" FROM "${schema}".members WHERE id=$1`, [client])).rows[0],
    { userTier: 'high', jobTitle: 'Cargo ficticio QA', areaId: area },
    'The category, job title and area come back with the area they point at.',
  );
  assert.deepEqual(
    pickPriority(
      (
        await pool.query(`SELECT * FROM "${schema}".tickets WHERE subject='QA recuperación' AND "ownerId"=$1`, [
          ownerId,
        ])
      ).rows[0],
    ),
    PRIORITY_FIXTURE(area),
    'F2: the priority source and the requester snapshot come back as they were.',
  );
  assert.deepEqual(
    (await pool.query(`SELECT "initialPriority","finalPriority" FROM "${schema}"."ticketSlaOutcomes"`)).rows,
    [{ initialPriority: 'high', finalPriority: 'normal' }],
  );
  assert.equal(result.files, expectedFiles);
  assert.equal(result.temporaryCredentialsRestored, false);
  if (quotaMigration) {
    assert.equal(
      (await pool.query(`SELECT count(*)::int AS n FROM "${schema}".tickets WHERE "ownerId"=$1`, [ownerId])).rows[0].n,
      2,
      'Recovery preserves both tickets despite the reduced cap.',
    );
    const profile = (
      await pool.query(
        `SELECT state,"limitsJson","mailEnabled","inboundEnabled" FROM "${schema}"."workspaceProfiles" WHERE "ownerId"=$1`,
        [ownerId],
      )
    ).rows[0];
    assert.equal(profile.state, 'draft');
    assert.equal(JSON.parse(profile.limitsJson).ticketsMonthly, 1);
    assert.equal(profile.mailEnabled, false);
    assert.equal(profile.inboundEnabled, false);
    for (const table of ['tickets', 'workspaceProfiles'])
      assert.equal(
        result.fingerprints.find(item => item.table === table).sha256,
        recovered.tables.find(item => item.name === table).sha256,
      );
    const before = await destinationFingerprints(schema);
    // Explicit id avoids advancing the shared public sequence on a rejected write.
    await assert.rejects(
      pool.query(
        `INSERT INTO "${schema}".tickets (id,"ownerId","creationKey",subject,"requesterName","requesterEmail",department,"createdAt","updatedAt","dueAt","isTest") VALUES (-2147483648,$1,$2,'QA alta rechazada','Cliente ficticio',$3,'Soporte',$4,$4,$4,true)`,
        [ownerId, randomUUID(), `${client}@example.test`, now],
      ),
      error => error.code === 'P0001' && error.message === 'workspace_quota_exceeded',
    );
    assert.deepEqual(
      await destinationFingerprints(schema),
      before,
      'Quota denial preserves every recovered row, profile and fingerprint.',
    );
    assert.equal(
      JSON.parse(
        (await pool.query('SELECT "limitsJson" FROM "workspaceProfiles" WHERE "ownerId"=$1', [ownerId])).rows[0]
          .limitsJson,
      ).ticketsMonthly,
      1,
      'Recovery never changes the source limit.',
    );
  }
  if (BACKUP_TABLES.includes('serviceContextNotificationSettings')) {
    assert.equal(
      (await pool.query(`SELECT enabled FROM "${schema}"."serviceContextNotificationSettings"`)).rows[0].enabled,
      false,
    );
    assert.equal(
      (await pool.query(`SELECT "leaseToken" FROM "${schema}"."serviceContextJobHealth"`)).rows[0].leaseToken,
      null,
    );
  }
  if (BACKUP_TABLES.includes('automationRules')) {
    const restoredSettings = (await pool.query(`SELECT enabled,"activatedAt" FROM "${schema}"."automationSettings"`))
      .rows[0];
    assert.deepEqual(restoredSettings, { enabled: false, activatedAt: null });
    const events = (await pool.query(`SELECT status,"lastErrorCode" FROM "${schema}"."automationEvents"`)).rows;
    assert.equal(events.filter(row => row.status === 'cancelled' && row.lastErrorCode === 'restore_paused').length, 1);
    assert.equal(events.filter(row => row.status === 'done').length, 1);
    const health = (
      await pool.query(
        `SELECT "lastStartedAt","processedEvents","lastErrorCode" FROM "${schema}"."automationJobHealth"`,
      )
    ).rows[0];
    assert.equal(health.lastStartedAt, null);
    assert.equal(health.processedEvents, 1);
    assert.equal(health.lastErrorCode, 'restore_paused');
    for (const table of [
      'taskTemplates',
      'automationRules',
      'automationRuleVersions',
      'automationExecutions',
      'ticketRelations',
    ])
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM "${schema}"."${table}"`)).rows[0].n, 1);
  }
  if (knowledgeFixture) {
    const { article, approvedRevision, draftRevision, publication, review, monthlyId, payloadJson, payloadHash } =
      knowledgeFixture;
    assert.deepEqual(
      (
        await pool.query(
          `SELECT title,body,version,"contentRevision","reviewState" FROM "${schema}".articles WHERE id=$1`,
          [article],
        )
      ).rows[0],
      {
        title: 'Guía ficticia en preparación',
        body: 'Borrador privado posterior a la publicación.',
        version: 3,
        contentRevision: 2,
        reviewState: 'draft',
      },
    );
    assert.deepEqual(
      (await pool.query(`SELECT id,revision FROM "${schema}"."knowledgeArticleRevisions" ORDER BY revision`)).rows,
      [
        { id: approvedRevision, revision: 1 },
        { id: draftRevision, revision: 2 },
      ],
    );
    assert.deepEqual(
      (await pool.query(`SELECT status,"revisionId" FROM "${schema}"."knowledgeArticleReviews" WHERE id=$1`, [review]))
        .rows[0],
      { status: 'approved', revisionId: approvedRevision },
    );
    assert.deepEqual(
      (
        await pool.query(
          `SELECT p.active,p."companyId",p."revisionId",r.body FROM "${schema}"."knowledgeArticlePublications" p JOIN "${schema}"."knowledgeArticleRevisions" r ON r.id=p."revisionId" WHERE p.id=$1`,
          [publication],
        )
      ).rows[0],
      {
        active: true,
        companyId: company,
        revisionId: approvedRevision,
        body: 'Versión aprobada y compartida con la empresa ficticia.',
      },
    );
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM "${schema}"."knowledgeEvents"`)).rows[0].n, 1);
    const monthly = (
      await pool.query(
        `SELECT "payloadJson","payloadHash","companyId","createdByMemberId" FROM "${schema}"."companyMonthlyReports" WHERE id=$1`,
        [monthlyId],
      )
    ).rows[0];
    assert.deepEqual(monthly, { payloadJson, payloadHash, companyId: company, createdByMemberId: owner });
    assert.equal(sha256(monthly.payloadJson), monthly.payloadHash);
    companyReportSchema.parse(JSON.parse(monthly.payloadJson));
    const restoredFeatures = JSON.parse(
      (await pool.query(`SELECT "featuresJson" FROM "${schema}"."evolutionFeatures" WHERE "ownerId"=$1`, [ownerId]))
        .rows[0].featuresJson,
    );
    assert.equal(
      restoredFeatures.knowledge,
      false,
      'Recovery pauses publication access without removing approved versions or company destinations.',
    );
    assert.equal(restoredFeatures.collaboration, true);
    assert.equal(
      JSON.parse(
        (await pool.query('SELECT "featuresJson" FROM "evolutionFeatures" WHERE "ownerId"=$1', [ownerId])).rows[0]
          .featuresJson,
      ).knowledge,
      true,
      'Recovery never changes the source workspace feature settings.',
    );
  }
  await assertTemporaryCredentialsNotRestored(schema);
  assert.equal(
    (await pool.query(`SELECT "remindersEnabled" FROM "${schema}"."notificationSettings"`)).rows[0].remindersEnabled,
    false,
  );
  assert.equal(
    (await pool.query(`SELECT status FROM "${schema}"."mailOutbox" WHERE id=$1`, [queuedId])).rows[0].status,
    'cancelled',
  );
  assert.equal(
    (await pool.query(`SELECT status FROM "${schema}"."mailOutbox" WHERE id=$1`, [processingId])).rows[0].status,
    'unknown',
  );
  if (!realStorage) {
    assert.equal(restoredFiles.size, expectedFiles);
    assert.deepEqual([...restoredFiles.values()].map(sha256).sort(), [...fileMap.values()].map(sha256).sort());
  } else
    assert.equal(
      realPaths.length,
      expectedFiles,
      'Two private QA objects were written and verified by the recovery operator.',
    );
  const countBefore = restoredFiles.size;
  await assert.rejects(
    restoreWorkspaceBackup(recovered, database, targetStorage, {
      environment: 'qa',
      schema,
      authSecret: fixtureAuthSecret,
    }),
    /empty destination/,
  );
  assert.equal(restoredFiles.size, countBefore, 'Refusing an occupied destination creates no new files.');
  if (realStorage) assert.equal(realPaths.length, expectedFiles);
  const brokenFiles = new Map(),
    broken = {
      ...fakeStorage(brokenFiles),
      async write(pathname, bytes) {
        brokenFiles.set(pathname, Buffer.from('corrupt'));
        void bytes;
      },
    };
  await assert.rejects(
    restoreWorkspaceBackup(recovered, database, broken, {
      environment: 'qa',
      schema: failedSchema,
      authSecret: fixtureAuthSecret,
    }),
    /checksum|size/i,
  );
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM "${failedSchema}".tickets`)).rows[0].n, 0);
  assert.equal(brokenFiles.size, 0, 'Failed pre-commit copies are cleaned after rollback.');
  // The v1 reader must also accept old archives, verify their original rows and invalidate
  // temporary credentials inside the recovery transaction before they become usable.
  const legacy = structuredClone(recovered);
  const legacyAttachments = legacy.tables.find(table => table.name === 'attachments');
  legacyAttachments.rows = legacyAttachments.rows.filter(row => row.kind !== 'contract');
  const legacyFileIds = new Set(legacyAttachments.rows.map(row => row.id));
  legacy.files = legacy.files.filter(file => legacyFileIds.has(file.attachmentId));
  legacy.tables = legacy.tables.filter(table => RELIABILITY_BACKUP_TABLES.includes(table.name));
  for (const table of legacy.tables) {
    const omitted = ADDED_BACKUP_COLUMNS[table.name] ?? [];
    table.columns = table.columns.filter(column => !omitted.includes(column));
    table.rows = table.rows.map(row => Object.fromEntries(table.columns.map(column => [column, row[column]])));
  }
  for (const row of legacy.tables.find(table => table.name === 'authAccount').rows)
    Object.assign(row, bearerCredentials);
  const legacyInvitations = legacy.tables.find(table => table.name === 'invitations');
  const sourceInvitations = (await pool.query('SELECT * FROM invitations WHERE "ownerId"=$1', [ownerId])).rows;
  // Current rows contain additive columns that did not exist in this historical
  // profile. Project every fixture row to its declared columns; never relax validation.
  legacyInvitations.rows = sourceInvitations.map(row =>
    Object.fromEntries(legacyInvitations.columns.map(column => [column, row[column]])),
  );
  assert.equal(legacyInvitations.rows.length, 1, 'The legacy fixture contains its original valid invitation.');
  assert.ok(
    legacyInvitations.rows.every(
      row =>
        Object.keys(row).length === legacyInvitations.columns.length &&
        Object.keys(row).every(column => legacyInvitations.columns.includes(column)),
    ),
  );
  for (const table of legacy.tables) table.sha256 = sha256(canonicalBackupRows(table.rows));
  validateBackup(legacy);
  const uncertainFiles = new Map(),
    uncertainDatabase = {
      async transaction(work) {
        const value = await database.transaction(work);
        void value;
        throw new Error('qa-lost-commit-response');
      },
    };
  await assert.rejects(
    restoreWorkspaceBackup(legacy, uncertainDatabase, fakeStorage(uncertainFiles), {
      environment: 'qa',
      schema: failedSchema,
    }),
    /lost-commit/,
  );
  assert.equal(uncertainFiles.size, 2, 'An uncertain commit never deletes files that the committed rows reference.');
  assert.equal(
    (await pool.query(`SELECT count(*)::int AS n FROM "${failedSchema}".tickets`)).rows[0].n,
    expectedTickets,
  );
  await assertTemporaryCredentialsNotRestored(failedSchema);
  // F1 (0023): a copy taken before the migration has no memberAreas table and no category, job title or area in
  // members (nor the audit's detailJson). It still validates and restores into the migrated schema, every person
  // comes back «normal» without job title or area, and every table keeps its original fingerprint.
  // F2: a copy older than 0023 is older than 0024 too: neither the priority source, the snapshot nor the outcome
  // priorities are in it.
  const preAreas = withoutPriorityColumns(structuredClone(recovered));
  preAreas.tables = preAreas.tables.filter(table => table.name !== 'memberAreas');
  for (const [name, omitted] of [
    ['members', ['userTier', 'jobTitle', 'areaId']],
    ['securityAudit', ['detailJson']],
  ]) {
    const table = preAreas.tables.find(item => item.name === name);
    assert.ok(table, name);
    assert.ok(
      omitted.every(column => (ADDED_BACKUP_COLUMNS[name] ?? []).includes(column)),
      name,
    );
    table.columns = table.columns.filter(column => !omitted.includes(column));
    table.rows = table.rows.map(row => Object.fromEntries(table.columns.map(column => [column, row[column]])));
    table.sha256 = sha256(canonicalBackupRows(table.rows));
  }
  assert.deepEqual(
    preAreas.tables.map(table => table.name),
    [...PRE_AREAS_BACKUP_TABLES],
  );
  validateBackup(preAreas);
  await cloneEmpty(preAreasSchema);
  const preAreasResult = await restoreWorkspaceBackup(preAreas, database, fakeStorage(new Map()), {
    environment: 'qa',
    schema: preAreasSchema,
    authSecret: fixtureAuthSecret,
  });
  assert.equal(preAreasResult.restored, true);
  assert.equal(preAreasResult.fingerprints.length, PRE_AREAS_BACKUP_TABLES.length);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM "${preAreasSchema}"."memberAreas"`)).rows[0].n, 0);
  const preAreasMembers = (
    await pool.query(`SELECT id,"userTier","jobTitle","areaId" FROM "${preAreasSchema}".members ORDER BY id`)
  ).rows;
  assert.equal(preAreasMembers.length, 3);
  for (const row of preAreasMembers)
    assert.deepEqual(
      { userTier: row.userTier, jobTitle: row.jobTitle, areaId: row.areaId },
      { userTier: 'normal', jobTitle: null, areaId: null },
    );
  assert.equal(
    (await pool.query(`SELECT count(*)::int AS n FROM "${preAreasSchema}".tickets`)).rows[0].n,
    expectedTickets,
  );
  for (const row of (await pool.query(`SELECT * FROM "${preAreasSchema}".tickets`)).rows)
    assert.deepEqual(pickPriority(row), PRIORITY_DEFAULTS);
  // F2 (0024): a copy taken after 0023 and before 0024 has every table (0024 adds none) but not the priority source,
  // the requester snapshot nor the outcome priorities. It validates and restores into the migrated schema: each ticket
  // keeps its priority with the source «default» and no snapshot (nothing is invented), each resolution keeps its
  // deadline with no priorities, the people keep their F1 attributes, and every table keeps its fingerprint.
  const prePriority = withoutPriorityColumns(structuredClone(recovered));
  assert.deepEqual(
    prePriority.tables.map(table => table.name),
    [...BACKUP_TABLES],
  );
  validateBackup(prePriority);
  await cloneEmpty(prePrioritySchema);
  const prePriorityResult = await restoreWorkspaceBackup(prePriority, database, fakeStorage(new Map()), {
    environment: 'qa',
    schema: prePrioritySchema,
    authSecret: fixtureAuthSecret,
  });
  assert.equal(prePriorityResult.restored, true);
  assert.equal(prePriorityResult.fingerprints.length, BACKUP_TABLES.length);
  const prePriorityTickets = (await pool.query(`SELECT * FROM "${prePrioritySchema}".tickets`)).rows;
  assert.equal(prePriorityTickets.length, expectedTickets);
  for (const row of prePriorityTickets) assert.deepEqual(pickPriority(row), PRIORITY_DEFAULTS);
  assert.deepEqual(
    (await pool.query(`SELECT "initialPriority","finalPriority" FROM "${prePrioritySchema}"."ticketSlaOutcomes"`)).rows,
    [{ initialPriority: null, finalPriority: null }],
  );
  assert.deepEqual(
    (
      await pool.query(`SELECT "userTier","jobTitle","areaId" FROM "${prePrioritySchema}".members WHERE id=$1`, [
        client,
      ])
    ).rows[0],
    { userTier: 'high', jobTitle: 'Cargo ficticio QA', areaId: area },
  );
  console.log(
    JSON.stringify({
      result: 'PASS',
      tables: BACKUP_TABLES.length,
      files: expectedFiles,
      storage: realStorage ? 'real-private-qa' : 'injected-private',
      checks: [
        'owner-only-export',
        'private-note-and-file-preservation',
        'credential-and-microsecond-preservation',
        'temporary-credentials-excluded',
        'legacy-v1-credentials-invalidated',
        'invited-members-preserved',
        'encrypted-exact-roundtrip',
        'real-foreign-keys',
        'empty-destination-only',
        'all-row-checksums',
        'private-file-hashes',
        'restored-deliveries-paused',
        'encrypted-mfa-preserved-with-original-key',
        'missing-or-wrong-mfa-key-fails-before-SQL',
        ...(quotaMigration
          ? [
              'schema-scoped-real-quota-triggers',
              'recovery-above-reduced-ticket-cap',
              'quota-denial-preserves-all-fingerprints',
            ]
          : []),
        ...(knowledgeFixture
          ? [
              'knowledge-approved-history-preserved',
              'knowledge-publication-access-paused',
              'monthly-report-exact-private-snapshot',
            ]
          : []),
        'corrupt-file-rollback',
        'uncertain-commit-keeps-files',
        'areas-restored-before-members',
        'pre-0023-backup-restores-with-defaults',
        'priority-source-and-snapshot-roundtrip',
        'pre-0024-backup-restores-with-defaults',
      ],
      externalEmailRequests: 0,
    }),
  );
} finally {
  const storageCleanupErrors = [];
  for (const pathname of realPaths) {
    try {
      assert.match(pathname, /^daybook\/qa\/restore\/[a-f0-9-]+\/[a-f0-9-]+\.bin$/);
      await baseTarget.remove(pathname);
    } catch (error) {
      storageCleanupErrors.push(error);
    }
  }
  // Test-owned isolated schemas only. No existing schema/table is dropped.
  for (const destination of [schema, failedSchema, preAreasSchema, prePrioritySchema])
    await pool.query(`DROP SCHEMA IF EXISTS "${destination}" CASCADE`);
  if (BACKUP_TABLES.includes('securityAudit'))
    assert.equal(
      (await pool.query('SELECT count(*)::int AS n FROM \"securityAudit\" WHERE \"ownerId\"=$1', [ownerId])).rows[0].n,
      0,
      'MFA audit fixtures must remain only in the manifest/isolated schemas.',
    );
  for (const table of [...BACKUP_TABLES]
    .reverse()
    .filter(table => !['authUser', 'authAccount', 'securityAudit'].includes(table))) {
    if (['userPreferences', 'securityProfiles', 'twoFactor'].includes(table)) {
      await pool.query(`DELETE FROM \"${table}\" WHERE \"userId\"=ANY($1::text[])`, [authIds]);
      continue;
    }
    const where =
      table === 'inboundMailJobFiles'
        ? '"providerId" IN (SELECT "providerId" FROM "inboundMailJobs" WHERE "ownerId"=$1)'
        : '"ownerId"=$1';
    await pool.query(`DELETE FROM "${table}" WHERE ${where}`, [ownerId]);
  }
  await pool.query('DELETE FROM "authAccount" WHERE "userId"=ANY($1::text[])', [authIds]);
  await pool.query('DELETE FROM "authUser" WHERE id=ANY($1::text[])', [authIds]);
  assert.equal(
    (await pool.query('SELECT count(*)::int AS n FROM organizations WHERE "ownerId"=$1', [ownerId])).rows[0].n,
    0,
  );
  assert.equal(
    (
      await pool.query('SELECT count(*)::int AS n FROM pg_namespace WHERE nspname=ANY($1::text[])', [
        [schema, failedSchema, preAreasSchema, prePrioritySchema],
      ])
    ).rows[0].n,
    0,
  );
  await pool.end();
  assert.equal(storageCleanupErrors.length, 0, 'All generated private QA objects must be removed.');
  console.log(
    `QA recovery cleanup PASS: test accounts, ${realStorage ? 'private QA objects' : 'in-memory files'} and isolated schemas removed.`,
  );
}
