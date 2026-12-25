/**
 * Migración 0024 (F2: prioridad derivada de la categoría del usuario), sin base de datos. Viene antes que el código de
 * F2: aquí solo se comprueba el SQL, su registro en el diario y su hash revisado. Las pruebas del código de F2 (respaldo,
 * exportación, borrado, derivación y confidencialidad) viajan con F2. Adaptada de scripts/migration-0024-sql.test.ts de
 * la rama F2 (1f1619c): el hash, además, debe ser el fijado en el operador de publicación.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVIEWED_EVOLUTION_MIGRATIONS } from './migrate-evolution-production.mjs';

const TAG = '0024_ticket_priority_source';
const bytes = readFileSync(`drizzle-postgres/${TAG}.sql`),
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

test('0024 is the reviewed file, byte for byte: its SHA-256 is the one pinned in the release operator', () => {
  const pinned = REVIEWED_EVOLUTION_MIGRATIONS.find(entry => entry.tag === TAG);
  assert.ok(pinned);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), pinned.hash);
  // The approved file of the F2 branch (1f1619c), frozen in review (Strange, F2 r1).
  assert.equal(pinned.hash, '2f03d27c3f26fb0f815fec58e36eced462f3992d95a6265eb7b56eae1e155b4a');
  assert.equal(pinned.when, 1793912017000);
});

test('0024 is registered in the journal right after 0023, with the reviewed timestamp convention', () => {
  const journal = JSON.parse(readFileSync('drizzle-postgres/meta/_journal.json', 'utf8'));
  assert.equal(journal.entries.length, 25);
  assert.deepEqual(journal.entries[24], {
    idx: 24,
    version: '7',
    when: 1793912000000 + 1000 * (24 - 7),
    tag: TAG,
    breakpoints: true,
  });
  assert.equal(journal.entries[23].tag, '0023_member_attributes');
});

test('0024 is additive only: no data write, no drop, no type change, no index, no table rewrite', () => {
  assert.equal(statements.length, 5, sql);
  for (const statement of statements) {
    assert.match(statement, /^ALTER TABLE (tickets|"ticketSlaOutcomes") ADD (COLUMN|CONSTRAINT)\b/, statement);
    assert.doesNotMatch(
      statement,
      /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|RENAME|TYPE|USING|SET DATA|INDEX|VALIDATE|REFERENCES|FOREIGN)\b/i,
      statement,
    );
  }
  // Every constraint on the existing, large tables skips the scan of existing rows: all of them hold by construction
  // (the constant default 'default' and NULL in every existing row).
  for (const statement of statements.filter(statement => /ADD CONSTRAINT/.test(statement)))
    assert.match(statement, /NOT VALID;$/, statement);
  // A volatile default (now(), random()) would rewrite the table under lock; only constants are allowed.
  for (const match of sql.matchAll(/DEFAULT\s+([^,;\n]+)/g)) assert.match(match[1].trim(), /^'[a-z]+'$/, match[0]);
});

test('0024 adds the ticket columns: the source NOT NULL with a constant default, the snapshots nullable, no FK', () => {
  const tickets = statements.find(statement => /^ALTER TABLE tickets ADD COLUMN/.test(statement)) ?? '';
  assert.equal(
    tickets,
    'ALTER TABLE tickets ADD COLUMN "prioritySource" text NOT NULL DEFAULT \'default\', ADD COLUMN "requesterTier" text, ADD COLUMN "requesterJobTitle" text, ADD COLUMN "requesterAreaId" text, ADD COLUMN "requesterAreaName" text;',
  );
  assert.ok(
    statements.includes(
      `ALTER TABLE tickets ADD CONSTRAINT tickets_priority_source CHECK ("prioritySource" IN ('default','tier','manual')) NOT VALID;`,
    ),
  );
  assert.ok(
    statements.includes(
      `ALTER TABLE tickets ADD CONSTRAINT tickets_requester_tier CHECK ("requesterTier" IN ('low','normal','high')) NOT VALID;`,
    ),
  );
  // The area is a historical snapshot: no foreign key (areas are archived, not deleted, and the name is copied).
  assert.doesNotMatch(sql, /REFERENCES/);
});

test('0024 adds the initial and the final priority to the frozen SLA outcome, nullable (earlier outcomes have none)', () => {
  assert.ok(
    statements.includes(
      'ALTER TABLE "ticketSlaOutcomes" ADD COLUMN "initialPriority" text, ADD COLUMN "finalPriority" text;',
    ),
  );
  assert.ok(
    statements.includes(
      `ALTER TABLE "ticketSlaOutcomes" ADD CONSTRAINT ticket_sla_outcomes_priorities CHECK ("initialPriority" IN ('low','normal','high','urgent') AND "finalPriority" IN ('low','normal','high','urgent')) NOT VALID;`,
    ),
  );
});
