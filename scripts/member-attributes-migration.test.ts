/**
 * F1 (migración 0023): categoría, cargo y área del usuario. Sin base de datos: la migración es aditiva y segura para
 * producción, el journal la registra, el respaldo acepta copias anteriores a 0023 y restaura las áreas antes que las
 * personas, la exportación del negocio las incluye y el borrado de una persona limpia los tres datos.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ADDED_BACKUP_COLUMNS,
  BACKUP_TABLES,
  BACKUP_TABLE_PROFILES,
  PRE_AREAS_BACKUP_TABLES,
  compatibleBackupColumns,
} from '../lib/backup-format';
import { BUSINESS_EXPORT_TABLES } from '../lib/business-export';
import { ownerTables } from './tenant-sql-scan';

const sql = readFileSync('drizzle-postgres/0023_member_attributes.sql', 'utf8');
/** The statements, without comments, split at drizzle's breakpoints. */
const statements = sql
  .split('--> statement-breakpoint')
  .map(part =>
    part
      .split('\n')
      .filter(line => !line.trim().startsWith('--'))
      .join('\n')
      .trim(),
  )
  .filter(Boolean);

test('0023 is registered in the journal right after 0022, with the reviewed timestamp convention', () => {
  const journal = JSON.parse(readFileSync('drizzle-postgres/meta/_journal.json', 'utf8'));
  // 0024 was appended after it: 0023 keeps its position, not the last one.
  assert.deepEqual(journal.entries[23], {
    idx: 23,
    version: '7',
    when: 1793912000000 + 1000 * (23 - 7),
    tag: '0023_member_attributes',
    breakpoints: true,
  });
  assert.equal(journal.entries[22].tag, '0022_control_campaigns');
});

test('0023 is additive only: no data write, no drop, no type change, no table rewrite', () => {
  assert.ok(statements.length >= 4, sql);
  for (const statement of statements) {
    assert.match(statement, /^(CREATE TABLE|CREATE UNIQUE INDEX|CREATE INDEX|ALTER TABLE)\b/, statement);
    assert.doesNotMatch(statement, /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|RENAME|TYPE|USING|SET DATA)\b/i, statement);
  }
  // Every constraint added to the existing, possibly large, members table skips the scan of existing rows (NOT VALID):
  // all of them hold by construction (the constant default «normal»; areaId is NULL in every existing row).
  const onMembers = statements.filter(statement => /^ALTER TABLE "?members"?/.test(statement));
  for (const statement of onMembers.filter(statement => /ADD CONSTRAINT/.test(statement)))
    assert.match(statement, /NOT VALID\s*;?$/, statement);
  // No index is built on members inside the release transaction (that would scan it under lock).
  assert.ok(!statements.some(statement => /^CREATE (UNIQUE )?INDEX\b[^;]*\bON "?members"?/.test(statement)));
});

test('0023 adds the three member columns: the category NOT NULL with a constant default, cargo and area nullable', () => {
  const columns = statements.filter(statement => /ADD COLUMN/.test(statement)).join('\n');
  assert.match(columns, /ADD COLUMN "userTier" text NOT NULL DEFAULT 'normal'(,|\s*;|\s*$)/);
  assert.match(columns, /ADD COLUMN "jobTitle" text(,|\s*;|\s*$)/);
  assert.match(columns, /ADD COLUMN "areaId" text(,|\s*;|\s*$)/);
  assert.doesNotMatch(columns, /"jobTitle" text NOT NULL|"areaId" text NOT NULL/);
  assert.match(sql, /CONSTRAINT members_user_tier CHECK \("userTier" IN \('low', ?'normal', ?'high'\)\) NOT VALID/);
  assert.match(sql, /CONSTRAINT members_job_title_length CHECK \(char_length\("jobTitle"\) <= 160\) NOT VALID/);
});

test('0023 creates memberAreas with its isolation keys and the composite foreign key from members', () => {
  const table = statements.find(statement => statement.startsWith('CREATE TABLE "memberAreas"'));
  assert.ok(table, 'CREATE TABLE "memberAreas"');
  assert.match(table, /"ownerId" text NOT NULL REFERENCES organizations\("ownerId"\)/);
  assert.match(table, /archived boolean NOT NULL DEFAULT false/);
  assert.match(table, /version integer NOT NULL DEFAULT 0/);
  assert.match(table, /CONSTRAINT member_areas_id_owner UNIQUE \(id, "ownerId"\)/);
  assert.match(
    sql,
    /CREATE UNIQUE INDEX member_areas_active_name ON "memberAreas" \("ownerId", lower\(name\)\) WHERE NOT archived/,
  );
  assert.match(
    sql,
    /ALTER TABLE members ADD CONSTRAINT members_area_owner FOREIGN KEY \("areaId", "ownerId"\) REFERENCES "memberAreas" \(id, "ownerId"\) NOT VALID/,
  );
  // The FK is created after its target table and its unique key.
  assert.ok(sql.indexOf('CREATE TABLE "memberAreas"') < sql.indexOf('members_area_owner'));
});

test('db/schema.ts declares the new columns and memberAreas, and the SQL scanner sees memberAreas as a tenant table', () => {
  const schema = readFileSync('db/schema.ts', 'utf8');
  for (const column of ["userTier: text('userTier')", "jobTitle: text('jobTitle')", "areaId: text('areaId')"])
    assert.ok(schema.includes(column), column);
  assert.match(schema, /export const memberAreas = pgTable\(\s*'memberAreas'/);
  assert.ok(ownerTables(schema, readFileSync('db/auth-schema.ts', 'utf8')).has('memberAreas'));
});

test('a backup taken before 0023 still validates and restores; new backups carry the areas before the members', () => {
  const tables = BACKUP_TABLES as readonly string[];
  assert.ok(tables.includes('memberAreas'));
  // The composite FK members → memberAreas: the areas go in first; quota limits stay last.
  assert.ok(tables.indexOf('memberAreas') < tables.indexOf('members'));
  assert.ok(tables.indexOf('organizations') < tables.indexOf('memberAreas'));
  assert.equal(tables.at(-1), 'workspaceProfiles');
  assert.deepEqual(
    [...PRE_AREAS_BACKUP_TABLES],
    tables.filter(name => name !== 'memberAreas'),
  );
  assert.ok(BACKUP_TABLE_PROFILES.includes(PRE_AREAS_BACKUP_TABLES));
  assert.ok(BACKUP_TABLE_PROFILES.includes(BACKUP_TABLES));
  const before = ['isTest', 'id', 'organizationId', 'ownerId', 'email', 'name', 'phone', 'phoneConfirmedAt'];
  const added = ['userTier', 'jobTitle', 'areaId'];
  assert.deepEqual(
    added.filter(column => !(ADDED_BACKUP_COLUMNS.members ?? []).includes(column)),
    [],
  );
  assert.equal(compatibleBackupColumns('members', [...before, ...added], before), true);
  assert.equal(compatibleBackupColumns('members', [...before, ...added], [...before, ...added]), true);
  // Only the reviewed additions may be missing.
  assert.equal(compatibleBackupColumns('members', [...before, ...added, 'unknown'], before), false);
  // The audit's detail (old and new value of each change) is also new in 0023.
  assert.equal(compatibleBackupColumns('securityAudit', ['id', 'action', 'detailJson'], ['id', 'action']), true);
});

test('the business export includes the areas', () => {
  assert.ok((BUSINESS_EXPORT_TABLES as readonly string[]).includes('memberAreas'));
});

test('erasing a person clears their cargo and area and resets the category to normal', () => {
  const source = readFileSync('lib/member-erasure.ts', 'utf8');
  const update = source.match(/UPDATE members SET status='revoked'[^`]*/)?.[0] ?? '';
  assert.match(update, /"userTier"='normal'/);
  assert.match(update, /"jobTitle"=NULL/);
  assert.match(update, /"areaId"=NULL/);
});
