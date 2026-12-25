/**
 * Migración 0023 (F1: categoría, cargo y área del usuario), sin base de datos. Viene antes que el código de F1: aquí solo
 * se comprueba el SQL, su registro en el diario y su hash revisado. Las pruebas del código de F1 (respaldo, exportación,
 * borrado y esquema) viajan con F1. Adaptada de scripts/member-attributes-migration.test.ts de la rama F1 (fe31e29).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVIEWED_EVOLUTION_MIGRATIONS } from './migrate-evolution-production.mjs';

const bytes = readFileSync('drizzle-postgres/0023_member_attributes.sql'),
  sql = bytes.toString('utf8');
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

test('0023 is the reviewed file, byte for byte: its SHA-256 is the one pinned in the release operator', () => {
  const pinned = REVIEWED_EVOLUTION_MIGRATIONS.find(entry => entry.tag === '0023_member_attributes');
  assert.ok(pinned);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), pinned.hash);
  // The approved file of the F1 branch (fe31e29), frozen in review.
  assert.equal(pinned.hash, 'c632734d597b2c4535e0c787453aa0f16185b11d62231c5154fcbfcb15ef189c');
});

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
  // The audit detail is nullable: earlier, append-only rows have none and the immutability trigger is not involved.
  assert.match(sql, /ALTER TABLE "securityAudit" ADD COLUMN "detailJson" text;\s*$/);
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
