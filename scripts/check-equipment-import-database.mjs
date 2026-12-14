/**
 * «Importar planilla» of Equipos (lib/equipment-import.ts) against a real Postgres: everything fictitious, inside one
 * transaction that is always rolled back. Checks that a valid file creates the equipment, companies and assignments,
 * that equipment already there is left as it is, and that a file with one bad row writes nothing.
 */
import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { importEquipmentInTransaction } from '../lib/equipment-import.ts';
import { databaseCheckCi } from './database-check-target.mjs';

const databaseCi = databaseCheckCi();
if (!databaseCi) {
  assert.equal(process.env.DAYBOOK_QA_ALLOW_TEST_DATABASE, '1');
  assert.equal(
    new URL(process.env.DATABASE_URL).hostname,
    'ep-falling-water-bbfa4ijl-pooler.c-15.us-east-1.aws.neon.tech',
  );
}
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'VAPID_PRIVATE_KEY']) assert.ok(!process.env[name]);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 }),
  client = await pool.connect();
const run = randomUUID().slice(0, 8),
  now = new Date().toISOString();
const one = async (sql, values) => (await client.query(sql, values)).rows[0];
const count = async (sql, values) => (await one(sql, values)).n;

async function member(space, role, label, companyId = null) {
  const id = randomUUID(),
    email = `qa-eqimport-${label}-${run}@example.test`;
  await client.query(
    `INSERT INTO members(id,"organizationId","ownerId","userId",name,email,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt","isTest",phone)
     VALUES($1,$2,$3,$4,$5,$6,$7,'active',$8,'own',$9,$9,$10,$11)`,
    [
      id,
      space.org,
      space.ownerId,
      randomUUID(),
      `QA ${label}`,
      email,
      role,
      companyId,
      now,
      role === 'client',
      '+56 9 1111 2222',
    ],
  );
  return { id, email };
}

async function company(space, name) {
  const id = randomUUID();
  await client.query(
    'INSERT INTO "customerCompanies"(id,"organizationId","ownerId",name,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$5)',
    [id, space.org, space.ownerId, name, now],
  );
  return id;
}

async function workspace(label) {
  const ownerId = randomUUID(),
    org = `qa-eqimport-${label}-${run}`;
  await client.query('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    org,
    ownerId,
    `QA equipment import ${label}`,
    now,
  ]);
  await seedQaWorkspaceProfiles(client, [ownerId], now);
  const space = { org, ownerId };
  const owner = await member(space, 'owner', `owner-${label}`);
  space.access = {
    organizationId: org,
    ownerId,
    userId: randomUUID(),
    sessionId: randomUUID(),
    role: 'owner',
    member: { id: owner.id, name: `QA owner ${label}`, email: owner.email, role: 'owner', status: 'active' },
  };
  return space;
}

const csv = (...rows) =>
  ['Empresa;ID del equipo;Tipo de equipo;N° de serie;Marca y modelo;Asignado a (correo)', ...rows].join('\r\n');
const assets = space => count('SELECT count(*)::int AS n FROM "customerAssets" WHERE "ownerId"=$1', [space.ownerId]);

try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const main = await workspace('main');
  const andes = await company(main, `Andes ${run}`);
  const rosa = await member(main, 'client', 'rosa', andes);
  // Already in the inventory, with the same data: left as it is.
  await client.query(
    `INSERT INTO "customerAssets"(id,"ownerId","companyId",name,category,serial,model,"assetTag","reminderBaselineAt","createdAt","updatedAt")
     VALUES($1,$2,$3,'Monitor QA-OLD-1','Monitor','OLD1','', 'QA-OLD-1',$4,$4,$4)`,
    [randomUUID(), main.ownerId, andes, now],
  );
  // The same ID in another workspace does not count.
  const other = await workspace('other');
  const otherCompany = await company(other, `Andes ${run}`);
  await client.query(
    `INSERT INTO "customerAssets"(id,"ownerId","companyId",name,category,serial,model,"assetTag","reminderBaselineAt","createdAt","updatedAt")
     VALUES($1,$2,$3,'Computador QA-NB-1','Computador','OTHER1','', 'QA-NB-1',$4,$4,$4)`,
    [randomUUID(), other.ownerId, otherCompany, now],
  );

  // A file with one bad row writes nothing.
  const before = await assets(main);
  const blocked = await importEquipmentInTransaction(client, main.access, {
    csv: csv(`Andes ${run};qa-nb-1;Computador;S1;HP;`, `Andes ${run};QA-NB-2;Tostadora;S2;;`),
    createMissingCompanies: false,
  });
  assert.ok('blocked' in blocked);
  assert.equal(blocked.blocked.summary.withProblems, 1);
  assert.equal(await assets(main), before);

  const result = await importEquipmentInTransaction(client, main.access, {
    csv: csv(
      `andes ${run};qa-nb-1;Computador;5cg 1;HP 440;${rosa.email.toUpperCase()}`,
      `Andes ${run};QA-MON-2;Monitor;S2;;`,
      `Andes ${run};QA-OLD-1;Monitor;old1;;`,
      `Minera ${run};QA-IMP-3;Impresora;S3;Epson;`,
    ),
    createMissingCompanies: true,
  });
  assert.deepEqual(result, { created: 3, existing: 1, assigned: 1, companiesCreated: [`Minera ${run}`] });
  assert.equal(await assets(main), before + 3);
  const laptop = await one('SELECT * FROM "customerAssets" WHERE "ownerId"=$1 AND "assetTag"=$2', [
    main.ownerId,
    'QA-NB-1',
  ]);
  assert.equal(laptop.companyId, andes);
  assert.equal(laptop.serial, '5CG 1');
  assert.equal(laptop.model, 'HP 440');
  assert.equal(laptop.category, 'Computador');
  assert.equal(laptop.assignedContactMemberId, rosa.id);
  const minera = await one('SELECT id, "organizationId" FROM "customerCompanies" WHERE "ownerId"=$1 AND name=$2', [
    main.ownerId,
    `Minera ${run}`,
  ]);
  assert.equal(minera.organizationId, main.org);
  assert.equal(
    (
      await one('SELECT "companyId" FROM "customerAssets" WHERE "ownerId"=$1 AND "assetTag"=$2', [
        main.ownerId,
        'QA-IMP-3',
      ])
    ).companyId,
    minera.id,
  );
  // The other workspace is untouched.
  assert.equal(
    (await one('SELECT serial FROM "customerAssets" WHERE "ownerId"=$1 AND "assetTag"=$2', [other.ownerId, 'QA-NB-1']))
      .serial,
    'OTHER1',
  );
  assert.equal(await assets(other), 1);

  // Importing the same file again creates nothing new: everything is already there.
  const again = await importEquipmentInTransaction(client, main.access, {
    csv: csv(`Andes ${run};QA-NB-1;Computador;5CG 1;HP 440;`, `Andes ${run};QA-MON-2;Monitor;S2;;`),
    createMissingCompanies: false,
  });
  assert.deepEqual(again, { created: 0, existing: 2, assigned: 0, companiesCreated: [] });
  assert.equal(await assets(main), before + 3);

  console.log('equipment import: all or nothing, normalized, assigned, companies created, other workspaces untouched');
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pool.end();
}
