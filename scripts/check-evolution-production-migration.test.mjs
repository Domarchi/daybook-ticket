import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MigrationOperatorError,
  EVOLUTION_PINNED_MIGRATIONS,
  REVIEWED_EVOLUTION_MIGRATIONS,
  MEMBER_ATTRIBUTES_CATALOG,
  TICKET_PRIORITY_SOURCE_CATALOG,
  analyzeReviewedEvolutionFile,
  evolutionConfirmTarget,
  validateEvolutionCliArguments,
  validateEvolutionProductionTargets,
  loadEvolutionMigrationArtifacts,
  validateEvolutionMigrationJournal,
  analyzeEvolutionSql,
  freezeEvolutionArtifacts,
  runEvolutionMigrationOperator,
  evolutionFailureReport,
} from './migrate-evolution-production.mjs';

const through = '0007',
  hash = value => createHash('sha256').update(value).digest('hex'),
  clone = value => structuredClone(value),
  compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const environment = {
  DATABASE_URL:
    'postgresql://fictional_user:fictional_password@ep-dawn-moon-bbwpjcrp-pooler.c-15.us-east-1.aws.neon.tech/daybook_ticket?sslmode=require',
  DIRECT_DATABASE_URL:
    'postgresql://fictional_user:fictional_password@ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket?sslmode=require&channel_binding=require',
  DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET: evolutionConfirmTarget(through),
  DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY: `evolution-through-${through}`,
};
const expectedJournal = EVOLUTION_PINNED_MIGRATIONS.slice(0, 8).map((entry, i) => ({
  id: i + 1,
  hash: entry.hash,
  created_at: String(entry.when),
}));
const column = (table, name, position, type = 'text', notNull = true, defaultValue = null) => ({
  table_name: table,
  column_name: name,
  position,
  data_type: type,
  not_null: notNull,
  column_default: defaultValue,
  identity: '',
  generated: '',
  collation: type === 'text' ? '100' : '0',
});
/** Every reviewed artifact, 0000 to 0024, already checked against its pinned hash. */
const latest = await loadEvolutionMigrationArtifacts('0024');
const constraintRow = item => ({
  table_name: item.table,
  constraint_name: item.name,
  type: item.type,
  validated: item.validated,
  deferrable: false,
  deferred: false,
  definition: item.definition,
});
const indexRow = item => ({ indexname: item.name, tablename: item.table, indexdef: item.definition });
/** Brings the base fixture (0000–0006) to a database where the first `applied` migrations are already in the journal. */
function evolve(state, applied) {
  state.journal = EVOLUTION_PINNED_MIGRATIONS.slice(0, applied).map((entry, i) => ({
    id: i + 1,
    hash: entry.hash,
    created_at: String(entry.when),
  }));
  for (const file of latest.files.slice(7, applied)) {
    for (const table of file.plan.tables)
      state.tables[table.name] = {
        columns: table.columns.map((field, i) =>
          column(table.name, field.column_name, i + 1, field.data_type, field.not_null, field.column_default),
        ),
        rows: [],
      };
    for (const field of file.plan.additions) {
      const table = (state.tables[field.table] ??= { columns: [column(field.table, 'id', 1)], rows: [] });
      table.columns.push(
        column(
          field.table,
          field.column_name,
          table.columns.length + 1,
          field.data_type,
          field.not_null,
          field.column_default,
        ),
      );
      for (const row of table.rows) row[field.column_name] = field.defaultValue;
    }
    const catalog = file.plan.catalog;
    for (const index of file.plan.indexes.filter(
      index => index.name !== 'push_subscription_endpoint' && !catalog?.indexes.some(item => item.name === index.name),
    ))
      state.indexes.push({
        indexname: index.name,
        tablename: index.table,
        indexdef: `CREATE INDEX ${index.name} ON public.${index.table} USING btree (id)`,
      });
    // 0023 and on: an applied migration left its whole reviewed catalog, exactly as PostgreSQL reports it.
    if (catalog) {
      state.constraints.push(...catalog.constraints.map(constraintRow));
      state.indexes.push(...catalog.indexes.map(indexRow));
    }
  }
  // The three reviewed replacements (0009, 0013, 0018), as they stand after being applied.
  state.indexes[0].indexdef =
    'CREATE UNIQUE INDEX push_subscription_endpoint ON public."pushSubscriptions" USING btree ("ownerId", "memberId", endpoint)';
  state.constraints[0].definition =
    "CHECK (kind = ANY (ARRAY['request'::text,'reply'::text,'note'::text,'contract'::text]))";
  const actions = /CHECK\(action IN \(([^)]*)\)\)/.exec(latest.files[18].content.toString('utf8'))[1];
  state.constraints.push({
    table_name: 'securityAudit',
    constraint_name: 'security_audit_action',
    type: 'c',
    validated: true,
    deferrable: false,
    deferred: false,
    definition: `CHECK (action IN (${actions}))`,
  });
}

/** Exercises the ACTUAL installed Drizzle migrator on a transactional fake client. It does not validate PostgreSQL syntax. */
class FixtureClient {
  constructor(options = {}) {
    this.options = options;
    this.queries = [];
    this.commits = 0;
    this.rollbacks = 0;
    const fixture = (name, fields, rows) => ({
      columns: fields.map((field, i) =>
        column(
          name,
          field,
          i + 1,
          ['id'].includes(field) && ['tickets', 'messages'].includes(name) ? 'integer' : 'text',
        ),
      ),
      rows,
    });
    this.state = {
      constraints: [
        {
          table_name: 'attachments',
          constraint_name: 'attachments_kind',
          type: 'c',
          validated: true,
          deferrable: false,
          deferred: false,
          definition: "CHECK (kind = ANY (ARRAY['request'::text,'reply'::text,'note'::text]))",
        },
      ],
      journal: clone(expectedJournal.slice(0, 7)),
      indexes: [
        {
          indexname: 'push_subscription_endpoint',
          tablename: 'pushSubscriptions',
          indexdef:
            'CREATE UNIQUE INDEX push_subscription_endpoint ON public."pushSubscriptions" USING btree (endpoint)',
        },
      ],
      tables: {
        organizations: fixture(
          'organizations',
          ['id', 'ownerId'],
          [{ id: 'fictional-org', ownerId: 'fictional-owner' }],
        ),
        authUser: fixture('authUser', ['id', 'email'], [{ id: 'fictional-user', email: 'PRIVATE_FICTIONAL_EMAIL' }]),
        authAccount: fixture(
          'authAccount',
          ['id', 'password'],
          [{ id: 'fictional-account', password: 'PRIVATE_FICTIONAL_PASSWORD_HASH' }],
        ),
        authSession: fixture(
          'authSession',
          ['id', 'token'],
          [{ id: 'fictional-session', token: 'PRIVATE_FICTIONAL_SESSION_TOKEN' }],
        ),
        members: fixture(
          'members',
          ['id', 'role', 'status'],
          [{ id: 'fictional-owner', role: 'owner', status: 'active' }],
        ),
        settings: fixture(
          'settings',
          ['ownerId', 'data'],
          [
            {
              ownerId: 'fictional-owner',
              data: '{"remindersEnabled":true,"automationEnabled":true,"requireStaffMfa":true}',
            },
          ],
        ),
        tickets: fixture(
          'tickets',
          ['id', 'subject', 'dueAt'],
          [{ id: 6, subject: 'PRIVATE_FICTIONAL_SUBJECT', dueAt: '2026-11-05T15:00:00.000Z' }],
        ),
        messages: fixture(
          'messages',
          ['id', 'body', 'kind'],
          [{ id: 1, body: 'PRIVATE_FICTIONAL_CONVERSATION ** literal text **', kind: 'reply' }],
        ),
        mailOutbox: fixture(
          'mailOutbox',
          ['id', 'payloadJson', 'status'],
          [{ id: 'fictional-mail', payloadJson: '{"text":"PRIVATE_FICTIONAL_FROZEN_MAIL"}', status: 'queued' }],
        ),
        attachments: fixture(
          'attachments',
          ['id', 'pathname'],
          [{ id: 'fictional-file', pathname: 'PRIVATE_FICTIONAL_BLOB_PATH' }],
        ),
        pushSubscriptions: fixture(
          'pushSubscriptions',
          ['id', 'ownerId', 'memberId', 'endpoint'],
          [
            {
              id: 'fictional-push',
              ownerId: 'fictional-owner',
              memberId: 'fictional-agent',
              endpoint: 'PRIVATE_FICTIONAL_PUSH_ENDPOINT',
            },
          ],
        ),
        'unknown"table': fixture(
          'unknown"table',
          ['strange"column'],
          [{ 'strange"column': 'PRIVATE_FICTIONAL_UNKNOWN_DATA' }],
        ),
      },
    };
    // 0004 created ticketSlaOutcomes (before this operator); 0024 is the first reviewed evolution that changes it.
    if (options.withOutcomes ?? options.applied >= 24)
      this.state.tables.ticketSlaOutcomes = fixture(
        'ticketSlaOutcomes',
        ['id', 'ticketId', 'resolvedAt'],
        [{ id: 'fictional-outcome', ticketId: '6', resolvedAt: '2026-11-05T16:00:00.000Z' }],
      );
    if (options.applied) evolve(this.state, options.applied);
    this.options.journalAfter ??= options.applied ? Math.max(24, options.applied + 1) : 8;
    this.initial = clone(this.state);
  }
  /** The reviewed file a statement handed over by the migrator comes from (0007 for the base fixture). */
  fileIndex(statement) {
    if (!this.options.applied) return 7;
    const index = latest.files.findIndex((file, i) => i >= 7 && file.content.toString('utf8').includes(statement));
    assert.ok(index >= 7, statement);
    return index;
  }
  /** Mirrors what PostgreSQL adds to its catalog for 0023: the reviewed rows, as pg_constraint and pg_indexes show them. */
  addReviewedCatalog(plan) {
    if (!plan.catalog) return;
    const explicit = new Set(
      analyzeEvolutionSql(23, latest.files[23].content.toString('utf8')).indexes.map(i => i.name),
    );
    for (const table of plan.tables) {
      for (const item of plan.catalog.constraints.filter(item => item.table === table.name))
        this.state.constraints.push(constraintRow(item));
      for (const item of plan.catalog.indexes.filter(item => item.table === table.name && !explicit.has(item.name)))
        this.state.indexes.push(indexRow(item));
    }
    for (const added of plan.constraints)
      this.state.constraints.push(
        constraintRow(plan.catalog.constraints.find(item => item.table === added.table && item.name === added.name)),
      );
  }
  newState(sql, values) {
    return sql
      .slice(sql.indexOf('FROM (') + 'FROM ('.length, sql.lastIndexOf(') evolution_new_state'))
      .split(' UNION ALL ')
      .map(part => {
        const subject = values[Number(/^SELECT \$(\d+)::text AS subject/.exec(part)[1]) - 1],
          table = /FROM public\."((?:""|[^"])*)"/.exec(part)[1].replaceAll('""', '"'),
          filter = /WHERE "((?:""|[^"])*)" IS DISTINCT FROM \$(\d+)::/.exec(part),
          rows = this.state.tables[table].rows.filter(row =>
            filter ? (row[filter[1].replaceAll('""', '"')] ?? null) !== values[Number(filter[2]) - 1] : true,
          );
        return { subject, invalid: String(rows.length) };
      })
      .sort((a, b) => compare(a.subject, b.subject));
  }
  catalog() {
    return Object.keys(this.state.tables)
      .sort(compare)
      .flatMap(name => this.state.tables[name].columns);
  }
  async query(input, values = []) {
    const sql = typeof input === 'string' ? input : input.text,
      trimmed = sql.trim(),
      result = rows => ({ rows, rowCount: rows.length });
    this.queries.push({ sql, values });
    if (this.options.fail?.(sql))
      throw Object.assign(new Error('PRIVATE_FICTIONAL_DATABASE_DETAIL'), { code: '55P03' });
    if (/^BEGIN ISOLATION LEVEL /.test(trimmed)) {
      assert.equal(this.outerSnapshot, undefined);
      this.outerSnapshot = clone(this.state);
      await this.options.onBegin?.();
      return result([]);
    }
    if (/^SET LOCAL /.test(trimmed)) return result([]);
    if (sql.includes('current_database()'))
      return result([{ name: this.options.database || 'daybook_ticket', version: '170006' }]);
    if (sql.includes('pg_try_advisory_xact_lock')) return result([{ locked: this.options.locked ?? true }]);
    if (/^SELECT hash, created_at FROM drizzle\.__drizzle_migrations/.test(trimmed))
      return result(clone(this.state.journal));
    if (sql.includes('format_type(a.atttypid')) return result(clone(this.catalog()));
    if (sql.includes('FROM pg_constraint')) return result(clone(this.state.constraints));
    if (sql.includes('FROM pg_indexes'))
      return result(clone([...this.state.indexes].sort((a, b) => compare(a.indexname, b.indexname))));
    if (/^LOCK TABLE /.test(trimmed)) {
      if (trimmed.startsWith('LOCK TABLE public.')) await this.options.afterTableLock?.(this.state);
      return result([]);
    }
    if (sql.includes('all_fingerprints')) {
      const fingerprints = [...sql.matchAll(/jsonb_build_array\((.*?)\)::text[\s\S]*?FROM public\."((?:""|[^"])*)"/g)]
        .map(match => {
          const names = [...match[1].matchAll(/"((?:""|[^"])*)"/g)].map(item => item[1].replaceAll('""', '"')),
            table = match[2].replaceAll('""', '"'),
            rows = this.state.tables[table].rows
              .map(row => hash(JSON.stringify(names.map(name => row[name] ?? null))))
              .sort(compare);
          return { table, columns: names.length, rows: String(rows.length), sha256: hash(rows.join('')) };
        })
        .sort((a, b) => compare(a.table, b.table));
      assert.deepEqual(
        fingerprints.map(row => row.table),
        values,
      );
      return result(fingerprints);
    }
    if (
      /^CREATE SCHEMA IF NOT EXISTS "drizzle"/.test(trimmed) ||
      /^CREATE TABLE IF NOT EXISTS "drizzle"\./.test(trimmed)
    )
      return result([]);
    if (/^select id, hash, created_at from "drizzle"\./.test(trimmed))
      return result([clone(this.state.journal.at(-1))]);
    if (/^SAVEPOINT /.test(trimmed)) {
      this.savepointSnapshot = clone(this.state);
      return result([]);
    }
    if (/^ROLLBACK TO SAVEPOINT /.test(trimmed)) {
      this.state = clone(this.savepointSnapshot);
      return result([]);
    }
    if (/^RELEASE SAVEPOINT /.test(trimmed)) {
      this.savepointSnapshot = undefined;
      if (!this.injected && this.state.journal.length === this.options.journalAfter) {
        await this.options.afterMigration?.(this.state);
        this.injected = true;
      }
      return result([]);
    }
    if (/^insert into "drizzle"\."__drizzle_migrations"/.test(trimmed)) {
      this.state.journal.push({ id: this.state.journal.length + 1, hash: values[0], created_at: String(values[1]) });
      return result([]);
    }
    if (/^(?:ALTER TABLE|CREATE TABLE|CREATE (?:UNIQUE )?INDEX)/.test(trimmed.replace(/^(?:--[^\n]*\n\s*)+/, ''))) {
      const plan = analyzeEvolutionSql(this.fileIndex(trimmed), sql);
      for (const table of plan.tables) {
        assert.equal(this.state.tables[table.name], undefined);
        this.state.tables[table.name] = {
          columns: table.columns.map((field, i) =>
            column(table.name, field.column_name, i + 1, field.data_type, field.not_null, field.column_default),
          ),
          rows: [],
        };
      }
      for (const field of plan.additions) {
        const table = this.state.tables[field.table];
        assert.ok(table);
        table.columns.push(
          column(
            field.table,
            field.column_name,
            table.columns.length + 1,
            field.data_type,
            field.not_null,
            field.column_default,
          ),
        );
        table.rows.forEach(row => {
          row[field.column_name] = field.defaultValue;
        });
      }
      for (const index of plan.indexes) {
        const reviewed = plan.catalog?.indexes.find(item => item.name === index.name);
        this.state.indexes.push(
          reviewed ? indexRow(reviewed) : { indexname: index.name, tablename: index.table, indexdef: sql.trim() },
        );
      }
      this.addReviewedCatalog(plan);
      return result([]);
    }
    if (sql.includes('evolution_new_state')) return result(this.newState(sql, values));
    if (trimmed === 'COMMIT') {
      if (this.options.commitFailure === 'before')
        throw Object.assign(new Error('PRIVATE_FICTIONAL_LOST_COMMIT'), { code: 'ECONNRESET' });
      assert.ok(this.outerSnapshot);
      this.commits++;
      this.outerSnapshot = undefined;
      if (this.options.commitFailure === 'after')
        throw Object.assign(new Error('PRIVATE_FICTIONAL_LOST_COMMIT'), { code: 'ECONNRESET' });
      return result([]);
    }
    if (trimmed === 'ROLLBACK') {
      this.rollbacks++;
      if (this.outerSnapshot) {
        this.state = clone(this.outerSnapshot);
        this.outerSnapshot = undefined;
      }
      return result([]);
    }
    throw new Error(`Unexpected fixture SQL: ${sql}`);
  }
}
const source = () => loadEvolutionMigrationArtifacts(through);
async function artifactFolder(t, change = () => undefined, load = source) {
  const artifacts = await load();
  change(artifacts);
  const directory = await mkdtemp(join(tmpdir(), 'daybook-evolution-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'meta'));
  await writeFile(join(directory, 'meta/_journal.json'), artifacts.journalText);
  for (const file of artifacts.files) await writeFile(join(directory, `${file.tag}.sql`), file.content);
  return directory;
}

test('evolution requires a single explicit reviewed prefix, exact confirmation and independent apply token', () => {
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0007'], {}), { mode: 'audit', through });
  assert.deepEqual(validateEvolutionCliArguments(['--through=0007', '--dry-run'], environment), {
    mode: 'dry-run',
    through,
  });
  assert.equal(validateEvolutionCliArguments(['--apply', '--through=0007'], environment).mode, 'apply');
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0014'], {}), {
    mode: 'audit',
    through: '0014',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0015'], {}), {
    mode: 'audit',
    through: '0015',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0016'], {}), {
    mode: 'audit',
    through: '0016',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0017'], {}), {
    mode: 'audit',
    through: '0017',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0018'], {}), {
    mode: 'audit',
    through: '0018',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0019'], {}), {
    mode: 'audit',
    through: '0019',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0020'], {}), {
    mode: 'audit',
    through: '0020',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0021'], {}), {
    mode: 'audit',
    through: '0021',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0022'], {}), {
    mode: 'audit',
    through: '0022',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0023'], {}), {
    mode: 'audit',
    through: '0023',
  });
  assert.deepEqual(validateEvolutionCliArguments(['--audit', '--through=0024'], {}), {
    mode: 'audit',
    through: '0024',
  });
  for (const args of [
    [],
    ['--audit'],
    ['--apply', '--audit'],
    ['--apply', '--through=0007', 'secret'],
    ['--audit', '--through=0006'],
    ['--audit', '--through=0025'],
    ['--audit', '--through=7'],
    ['--audit', '--through=0007,0009'],
    ['--audit', '--through=0007;SELECT 1'],
  ])
    assert.throws(() => validateEvolutionCliArguments(args, environment), MigrationOperatorError);
  for (const mode of ['--dry-run', '--apply'])
    assert.throws(() => validateEvolutionCliArguments([mode, '--through=0007'], {}), MigrationOperatorError);
  for (const token of [undefined, '0007', 'true', 'evolution-through-0008'])
    assert.throws(
      () =>
        validateEvolutionCliArguments(['--apply', '--through=0007'], {
          ...environment,
          DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY: token,
        }),
      MigrationOperatorError,
    );
  assert.throws(
    () =>
      validateEvolutionCliArguments(['--dry-run', '--through=0007'], {
        ...environment,
        DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET: evolutionConfirmTarget('0008'),
      }),
    MigrationOperatorError,
  );
});
test('both exact production hosts, database and allowlisted TLS options are mandatory', () => {
  assert.equal(new URL(validateEvolutionProductionTargets(environment)).searchParams.get('sslmode'), 'verify-full');
  for (const field of ['DATABASE_URL', 'DIRECT_DATABASE_URL'])
    for (const value of [
      undefined,
      'postgresql://x:y@localhost/daybook_ticket?sslmode=require',
      environment[field].replace('/daybook_ticket?', '/other?'),
      environment[field].replace('sslmode=require', 'sslmode=disable'),
      environment[field].replace('sslmode=require', 'sslmode=prefer'),
      `${environment[field]}&host=localhost`,
      `${environment[field]}&options=-c%20search_path%3Devil`,
      `${environment[field]}&dbname=other`,
      `${environment[field]}&sslmode=require`,
      `${environment[field]}&channel_binding=disable`,
      `${environment[field]}#secret`,
      environment[field].replace('.neon.tech/', '.neon.tech:5433/'),
    ])
      assert.throws(
        () => validateEvolutionProductionTargets({ ...environment, [field]: value }),
        MigrationOperatorError,
      );
  assert.throws(
    () => validateEvolutionProductionTargets({ ...environment, DIRECT_DATABASE_URL: environment.DATABASE_URL }),
    MigrationOperatorError,
  );
  assert.throws(
    () => validateEvolutionProductionTargets({ ...environment, NODE_TLS_REJECT_UNAUTHORIZED: '0' }),
    error => error.operatorCode === 'tls_verification_must_remain_enabled',
  );
});
test('only immutable base and reviewed evolution sources may enter a contiguous snapshot', async t => {
  const artifacts = await source();
  assert.equal(artifacts.files.length, 8);
  assert.equal(
    REVIEWED_EVOLUTION_MIGRATIONS[0].hash,
    '19a2066c705193953e3aae2aaf3311bebf732dd7de38f6632a96f79d4da597a5',
  );
  assert.ok(artifacts.files.every((file, i) => hash(file.content) === EVOLUTION_PINNED_MIGRATIONS[i].hash));
  if (EVOLUTION_PINNED_MIGRATIONS.length <= 13)
    await assert.rejects(
      loadEvolutionMigrationArtifacts(String(EVOLUTION_PINNED_MIGRATIONS.length).padStart(4, '0')),
      error => error.operatorCode === 'evolution_prefix_not_reviewed',
    );
  for (const i of [0, 3, 6, 7]) {
    const directory = await artifactFolder(t, a => {
      a.files[i].content = Buffer.from('SELECT 1;');
    });
    await assert.rejects(
      loadEvolutionMigrationArtifacts(through, directory),
      error => error.operatorCode === 'migration_source_hash_mismatch',
    );
  }
  for (const change of [
    j => {
      j.entries[7].when++;
    },
    j => {
      j.entries[7].idx = 9;
    },
    j => {
      j.entries[7].when = j.entries[6].when;
    },
    j => {
      j.entries[7].tag = '../private';
    },
    j => {
      j.entries.splice(2, 1);
    },
    j => {
      j.entries[0].breakpoints = false;
    },
  ]) {
    const directory = await artifactFolder(t, a => {
      const journal = JSON.parse(a.journalText);
      change(journal);
      a.journalText = JSON.stringify(journal);
    });
    await assert.rejects(loadEvolutionMigrationArtifacts(through, directory), MigrationOperatorError);
  }
  const directory = await artifactFolder(t, a => {
    const journal = JSON.parse(a.journalText);
    journal.entries.push({ idx: 8, version: '7', when: 1793912001000, tag: '0008_unreviewed', breakpoints: true });
    a.journalText = JSON.stringify(journal);
  });
  assert.equal((await loadEvolutionMigrationArtifacts(through, directory)).files.length, 8);
});
test('database journal must be the exact immutable prefix, without gaps, amendments or downgrades', () => {
  assert.equal(validateEvolutionMigrationJournal(expectedJournal.slice(0, 7), through), 7);
  assert.equal(validateEvolutionMigrationJournal(expectedJournal, through), 8);
  for (const rows of [
    [],
    expectedJournal.slice(0, 6),
    [...expectedJournal, expectedJournal[7]],
    [...expectedJournal].reverse(),
    expectedJournal.map((row, i) => (i === 2 ? { ...row, hash: 'amended' } : row)),
    expectedJournal.map((row, i) => (i === 7 ? { ...row, created_at: String(Number(row.created_at) + 1) } : row)),
  ])
    assert.throws(() => validateEvolutionMigrationJournal(rows, through), MigrationOperatorError);
});
test('SQL guard rejects top-level data writes, destructive or executable commands and nonliteral defaults', () => {
  for (const sql of [
    'DROP TABLE tickets;',
    'TRUNCATE tickets;',
    'DELETE FROM tickets;',
    "UPDATE tickets SET status='resolved';",
    'INSERT INTO tickets VALUES(1);',
    'ALTER TABLE tickets DROP COLUMN subject;',
    'ALTER TABLE tickets ALTER COLUMN subject TYPE integer;',
    'DO $$ BEGIN DELETE FROM tickets; END $$;',
    'SELECT secret FROM members;',
    'CREATE TABLE x AS SELECT * FROM tickets;',
    'CREATE TABLE x(id text DEFAULT current_user);',
    'CREATE TABLE x(id text); UPDATE tickets SET id=2;',
    'CREATE OR REPLACE FUNCTION x() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW;END$$;',
  ])
    assert.throws(() => analyzeEvolutionSql(7, sql), MigrationOperatorError);
  for (const sql of [
    'CREATE TABLE "evolutionFeatures" ("featuresJson" text DEFAULT \'{"pilots":true}\');',
    'CREATE TABLE "automationSettings" (enabled boolean DEFAULT true);',
    'ALTER TABLE "authUser" ADD COLUMN "twoFactorEnabled" boolean NOT NULL DEFAULT true;',
    'CREATE TABLE "workspaceProfiles" (state text DEFAULT \'active\');',
  ])
    assert.throws(
      () => analyzeEvolutionSql(sql.includes('authUser') ? 12 : sql.includes('workspaceProfiles') ? 13 : 7, sql),
      error => error.operatorCode === 'unsafe_evolution_activation_default',
    );
  const parsed = analyzeEvolutionSql(
    7,
    "/* UPDATE ignored comment */ CREATE TABLE x(id text DEFAULT 'DELETE; DROP TABLE (tickets)'); -- TRUNCATE ignored\n",
  );
  assert.equal(parsed.tables[0].columns[0].defaultValue, 'DELETE; DROP TABLE (tickets)');
  assert.throws(
    () => analyzeEvolutionSql(7, 'ALTER TABLE tickets ADD COLUMN risky text NOT NULL;'),
    error => error.operatorCode === 'unsafe_nonnullable_evolution_addition',
  );
});
test('only reviewed attachment-kind and tenant-scoped push index replacement exceptions are allowed', () => {
  assert.doesNotThrow(() =>
    analyzeEvolutionSql(
      9,
      "ALTER TABLE attachments DROP CONSTRAINT attachments_kind; ALTER TABLE attachments ADD CONSTRAINT attachments_kind CHECK(kind IN ('request','reply','note','contract'));",
    ),
  );
  for (const index of [7, 8, 10, 11, 12, 13, 18])
    assert.throws(
      () => analyzeEvolutionSql(index, 'ALTER TABLE attachments DROP CONSTRAINT attachments_kind;'),
      MigrationOperatorError,
    );
  const replacement =
    'DROP INDEX "push_subscription_endpoint"; CREATE UNIQUE INDEX "push_subscription_endpoint" ON "pushSubscriptions" ("ownerId","memberId",endpoint);';
  assert.equal(analyzeEvolutionSql(13, replacement).replacesPushEndpoint, true);
  for (const sql of [
    'DROP INDEX "push_subscription_endpoint";',
    replacement.replace('"ownerId","memberId",', ''),
    replacement.replace('"memberId"', '"otherId"'),
    replacement.replace('UNIQUE ', ''),
    replacement.replace('"push_subscription_endpoint"', '"other"'),
    replacement + ' DROP TABLE "pushSubscriptions";',
  ])
    assert.throws(() => analyzeEvolutionSql(13, sql), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(12, replacement), MigrationOperatorError);
});
test('private snapshot copies checked buffers and is owner-only on disk', async t => {
  const artifacts = await source(),
    directory = await freezeEvolutionArtifacts(through, artifacts);
  t.after(() => rm(directory, { recursive: true, force: true }));
  artifacts.files[7].content.fill(0);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  assert.equal((await stat(join(directory, 'meta'))).mode & 0o777, 0o700);
  assert.equal((await stat(join(directory, 'meta/_journal.json'))).mode & 0o777, 0o600);
  assert.equal(hash(await readFile(join(directory, '0007_collaboration.sql'))), REVIEWED_EVOLUTION_MIGRATIONS[0].hash);
  assert.equal((await stat(join(directory, '0007_collaboration.sql'))).mode & 0o777, 0o600);
});
test('audit is one read-only snapshot and does not lock, migrate, write data or disclose content', async () => {
  const client = new FixtureClient(),
    report = await runEvolutionMigrationOperator(client, { through });
  assert.equal(report.committed, false);
  assert.equal(report.migration, 'pending');
  assert.deepEqual(report.pendingMigrations, ['0007_collaboration']);
  assert.equal(client.queries[0].sql, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
  assert.equal(
    client.queries.some(
      ({ sql }) =>
        /^\s*(LOCK|CREATE|ALTER|INSERT|UPDATE|DELETE|COMMIT|SAVEPOINT)\b/i.test(sql) ||
        sql.includes('pg_try_advisory_xact_lock'),
    ),
    false,
  );
  assert.deepEqual(client.state, client.initial);
  assert.ok(report.fingerprints.some(row => row.table === 'unknown"table'));
  assert.equal(/PRIVATE_FICTIONAL|fictional_password/.test(JSON.stringify(report)), false);
});
test('dry-run executes installed migrator inside one savepoint and restores all schema, journal and data', async () => {
  const client = new FixtureClient(),
    report = await runEvolutionMigrationOperator(client, { mode: 'dry-run', through });
  assert.equal(report.migration, 'would_apply');
  assert.equal(report.committed, false);
  assert.equal(client.commits, 0);
  assert.deepEqual(client.state, client.initial);
  for (const command of ['BEGIN ', 'SAVEPOINT ', 'RELEASE SAVEPOINT '])
    assert.equal(client.queries.filter(({ sql }) => sql.startsWith(command)).length, 1);
  assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
  assert.equal(
    client.queries.some(({ sql }) => /CREATE TABLE "messageMentions"/.test(sql)),
    true,
  );
  assert.equal(
    client.queries.some(({ sql }) => /CREATE TABLE "tickets"/.test(sql)),
    false,
  );
  const inserted = client.queries.filter(({ sql }) => /^\s*insert into\b/i.test(sql));
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].values[0], REVIEWED_EVOLUTION_MIGRATIONS[0].hash);
});
test('apply commits once after locking every table and preserving credentials, sessions, files, deadlines and frozen mail', async () => {
  const client = new FixtureClient(),
    report = await runEvolutionMigrationOperator(client, { mode: 'apply', through });
  assert.equal(report.committed, true);
  assert.equal(client.commits, 1);
  assert.equal(client.state.journal.length, 8);
  assert.equal(report.preservedTables, 12);
  assert.equal(report.preservedRows, '12');
  assert.equal(client.queries.at(-1).sql, 'COMMIT');
  assert.ok(report.newState.every(row => row.invalid === '0'));
  for (const [table, field] of [
    ['authAccount', 'password'],
    ['authSession', 'token'],
    ['attachments', 'pathname'],
    ['tickets', 'dueAt'],
    ['messages', 'body'],
    ['mailOutbox', 'payloadJson'],
    ['settings', 'data'],
  ])
    assert.equal(client.state.tables[table].rows[0][field], client.initial.tables[table].rows[0][field]);
  assert.equal(client.state.tables.messages.rows[0].replyToMessageId, null);
  assert.equal(client.state.tables.mailOutbox.rows[0].sourceMessageId, null);
  const locks = client.queries.find(({ sql }) => sql.startsWith('LOCK TABLE public.')).sql;
  assert.ok(locks.includes('public."unknown""table"'));
  assert.ok(locks.includes('"authSession"'));
  assert.equal(/PRIVATE_FICTIONAL|fictional_password/.test(JSON.stringify(report)), false);
});
test('already-applied audits and write modes preserve live controls and never rerun migration or commit', async () => {
  const client = new FixtureClient();
  await runEvolutionMigrationOperator(client, { mode: 'apply', through });
  client.state.tables.evolutionFeatures.rows.push({
    ownerId: 'fictional-owner',
    featuresJson: '{"collaboration":true,"security":true}',
    version: 2,
    updatedAt: '2026-11-05T15:00:00Z',
  });
  client.state.tables.userPreferences.rows.push({
    userId: 'fictional-user',
    theme: 'dark',
    updatedAt: '2026-11-05T15:00:00Z',
  });
  client.state.tables.mailOutbox.rows[0].sourceMessageId = 1;
  const preserved = clone(client.state);
  for (const mode of ['audit', 'dry-run', 'apply']) {
    client.queries = [];
    const report = await runEvolutionMigrationOperator(client, { mode, through });
    assert.equal(report.migration, 'already_applied_no_changes');
    assert.equal(report.committed, false);
    assert.deepEqual(client.state, preserved);
    assert.equal(
      client.queries.some(({ sql }) => /^\s*(CREATE|ALTER|INSERT|UPDATE|DELETE|SAVEPOINT|COMMIT)\b/i.test(sql)),
      false,
    );
  }
});
test('artifact changes after checking cannot influence the standard migrator snapshot', async () => {
  const artifacts = await source(),
    client = new FixtureClient({ onBegin: () => artifacts.files[7].content.fill(0) });
  assert.equal(
    (await runEvolutionMigrationOperator(client, { mode: 'dry-run', through, artifacts })).migration,
    'would_apply',
  );
  const tampered = await source();
  tampered.files[7].content.fill(0);
  const untouched = new FixtureClient();
  await assert.rejects(
    runEvolutionMigrationOperator(untouched, { mode: 'apply', through, artifacts: tampered }),
    MigrationOperatorError,
  );
  assert.equal(untouched.queries.length, 0);
});
test('wrong target, contention, lock timeout, schema races and DDL failures roll back', async () => {
  for (const options of [
    { database: 'other' },
    { locked: false },
    { fail: sql => sql.startsWith('LOCK TABLE public.') },
    { fail: sql => /CREATE TABLE "ticketFollowers"/.test(sql) },
    {
      afterTableLock: state => {
        state.tables.authSession.columns[1].column_default = "'changed'::text";
      },
    },
  ]) {
    const client = new FixtureClient(options);
    await assert.rejects(runEvolutionMigrationOperator(client, { mode: 'apply', through }));
    assert.equal(client.commits, 0);
    assert.equal(client.queries.at(-1).sql, 'ROLLBACK');
    assert.deepEqual(client.state, client.initial);
  }
});
test('journal amendments, partial schema and missing applied indexes stop before migration', async () => {
  for (const change of [
    state => {
      state.journal[0].hash = 'changed';
    },
    state => {
      state.tables.messageMentions = { rows: [], columns: [column('messageMentions', 'id', 1)] };
    },
    state => {
      state.tables.messages.columns.push(column('messages', 'replyToMessageId', 4, 'integer', false));
    },
  ]) {
    const client = new FixtureClient();
    change(client.state);
    const before = clone(client.state);
    await assert.rejects(runEvolutionMigrationOperator(client, { mode: 'apply', through }), MigrationOperatorError);
    assert.equal(
      client.queries.some(({ sql }) => /^\s*(CREATE|ALTER|INSERT|SAVEPOINT)\b/i.test(sql)),
      false,
    );
    assert.deepEqual(client.state, before);
  }
  const client = new FixtureClient();
  await runEvolutionMigrationOperator(client, { mode: 'apply', through });
  client.state.indexes = client.state.indexes.filter(row => row.indexname !== 'message_mentions_recipient');
  await assert.rejects(
    runEvolutionMigrationOperator(client, { through }),
    error => error.operatorCode === 'evolution_index_missing',
  );
});
test('all data, column, new-state, index and journal fault injections abort before commit', async () => {
  const cases = [
    [
      state => {
        state.tables.authAccount.rows[0].password = 'changed';
      },
      'original_data_preservation_failed',
    ],
    [
      state => {
        state.tables.mailOutbox.rows[0].payloadJson = 'changed';
      },
      'original_data_preservation_failed',
    ],
    [
      state => {
        state.tables.attachments.rows[0].pathname = 'changed';
      },
      'original_data_preservation_failed',
    ],
    [
      state => {
        state.tables.authSession.columns[1].collation = '999';
      },
      'existing_column_definition_changed',
    ],
    [
      state => {
        state.tables.unknown = { rows: [], columns: [column('unknown', 'id', 1)] };
      },
      'unexpected_public_schema_change',
    ],
    [
      state => {
        state.tables.messages.columns.push(column('messages', 'extra', 5));
      },
      'unexpected_public_column_change',
    ],
    [
      state => {
        state.tables.userPreferences.columns[1].column_default = "'dark'::text";
      },
      'evolution_table_schema_mismatch',
    ],
    [
      state => {
        state.tables.messages.columns.find(row => row.column_name === 'replyToMessageId').not_null = true;
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        state.tables.messages.rows[0].replyToMessageId = 99;
      },
      'unexpected_evolution_backfill',
    ],
    [
      state => {
        state.tables.evolutionFeatures.rows.push({ ownerId: 'new', featuresJson: '{"pilots":true}' });
      },
      'unexpected_evolution_backfill',
    ],
    [
      state => {
        state.indexes[0].indexdef =
          'CREATE UNIQUE INDEX push_subscription_endpoint ON public."pushSubscriptions" ("memberId",endpoint)';
      },
      'existing_index_definition_changed',
    ],
    [
      state => {
        state.indexes = state.indexes.filter(row => row.indexname !== 'ticket_followers_owner');
      },
      'evolution_index_missing',
    ],
    [
      state => {
        state.journal[7].hash = 'changed';
      },
      'unexpected_database_journal',
    ],
    [
      state => {
        state.constraints[0].definition = 'CHECK (true)';
      },
      'existing_constraint_definition_changed',
    ],
  ];
  for (const [afterMigration, code] of cases) {
    const client = new FixtureClient({ afterMigration });
    await assert.rejects(
      runEvolutionMigrationOperator(client, { mode: 'apply', through }),
      error => error.operatorCode === code,
      code,
    );
    assert.equal(client.commits, 0);
    assert.deepEqual(client.state, client.initial);
  }
});
test('lost COMMIT responses remain uncertain even when the server committed and are never retried', async () => {
  for (const commitFailure of ['before', 'after']) {
    const client = new FixtureClient({ commitFailure });
    let failure;
    try {
      await runEvolutionMigrationOperator(client, { mode: 'apply', through });
    } catch (error) {
      failure = evolutionFailureReport(error);
    }
    assert.deepEqual(failure, {
      result: 'FAIL',
      code: 'commit_outcome_unknown',
      committed: 'unknown',
      nextAction: 'audit_before_any_retry',
    });
    assert.equal(client.queries.filter(({ sql }) => sql === 'COMMIT').length, 1);
    assert.equal(client.state.journal.length, commitFailure === 'after' ? 8 : 7);
    client.options.commitFailure = undefined;
    const audit = await runEvolutionMigrationOperator(client, { through });
    assert.equal(audit.migration, commitFailure === 'after' ? 'already_applied_no_changes' : 'pending');
    assert.equal(audit.committed, false);
  }
});
test('failure summaries never print credentials, arbitrary operator codes or row/error detail', () => {
  for (const error of [
    new Error('PRIVATE_FICTIONAL_CREDENTIAL'),
    { code: 'PRIVATE_FICTIONAL_PASSWORD', detail: 'PRIVATE_FICTIONAL_TICKET' },
    { operatorCode: 'PRIVATE_FICTIONAL' },
  ])
    assert.deepEqual(evolutionFailureReport(error), { result: 'FAIL', code: 'operator_failed' });
  assert.deepEqual(evolutionFailureReport(new MigrationOperatorError('original_data_preservation_failed')), {
    result: 'FAIL',
    code: 'original_data_preservation_failed',
  });
  assert.deepEqual(evolutionFailureReport({ cause: { code: '55P03', message: 'PRIVATE_FICTIONAL_PASSWORD' } }), {
    result: 'FAIL',
    code: '55P03',
  });
});

test('0014 adds only the two reviewed ticket-queue indexes: no extension, data, column or constraint change', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0014');
  assert.equal(artifacts.files.length, 15);
  const last = artifacts.files[14];
  assert.equal(last.tag, '0014_ticket_queue_indexes');
  assert.equal(last.when, 1793912007000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(14, sql);
  assert.deepEqual(plan.indexes, [
    { name: 'tickets_owner_assignee_page', table: 'tickets' },
    { name: 'tickets_owner_active_page', table: 'tickets' },
  ]);
  assert.deepEqual([plan.tables, plan.additions], [[], []]);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  // The grammar still refuses anything that is not an index: extensions (pg_trgm was measured and left out), data and drops.
  for (const statement of [
    'CREATE EXTENSION pg_trgm;',
    'DROP INDEX tickets_owner_page;',
    "UPDATE tickets SET status = 'open';",
    'CREATE INDEX CONCURRENTLY x ON tickets (id) ; INSERT INTO tickets DEFAULT VALUES;',
  ])
    assert.throws(() => analyzeEvolutionSql(14, `${sql}\n${statement}`), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0015 adds only five nullable ticket columns: no default, backfill, constraint, index or data change', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0015');
  assert.equal(artifacts.files.length, 16);
  const last = artifacts.files[15];
  assert.equal(last.tag, '0015_ticket_categories');
  assert.equal(last.when, 1793912008000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(15, sql);
  assert.deepEqual(
    plan.additions,
    ['faultGroup', 'faultElement', 'requirement', 'categorySource', 'categoryConfidence'].map(column_name => ({
      table: 'tickets',
      column_name,
      data_type: 'text',
      not_null: false,
      column_default: null,
      defaultValue: null,
    })),
  );
  assert.deepEqual([plan.tables, plan.indexes], [[], []]);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  // Still refused: a backfill, a NOT NULL column without default, dropping or changing anything.
  for (const statement of [
    'UPDATE tickets SET "faultGroup" = \'other\';',
    'ALTER TABLE tickets ADD COLUMN "extra" text NOT NULL;',
    'ALTER TABLE tickets DROP COLUMN "faultGroup";',
    'DROP INDEX tickets_owner_page;',
  ])
    assert.throws(() => analyzeEvolutionSql(15, `${sql}\n${statement}`), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0016 adds the nullable inventory ID with a unique index and one new empty table: no backfill or destructive DDL', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0016');
  assert.equal(artifacts.files.length, 17);
  const last = artifacts.files[16];
  assert.equal(last.tag, '0016_equipment_and_requirements');
  assert.equal(last.when, 1793912009000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(16, sql);
  assert.deepEqual(plan.additions, [
    {
      table: 'customerAssets',
      column_name: 'assetTag',
      data_type: 'text',
      not_null: false,
      column_default: null,
      defaultValue: null,
    },
  ]);
  assert.deepEqual(plan.indexes, [
    { name: 'customer_assets_owner_tag', table: 'customerAssets' },
    { name: 'ticket_fulfillment_owner_stage', table: 'ticketFulfillment' },
  ]);
  assert.deepEqual(
    plan.tables.map(table => table.name),
    ['ticketFulfillment'],
  );
  const columns = plan.tables[0].columns;
  assert.deepEqual(
    columns.map(column => column.column_name),
    [
      'ticketId',
      'ownerId',
      'stage',
      'expectedOn',
      'delayReason',
      'delayNote',
      'delayedAt',
      'deliveredAt',
      'deliveredBy',
      'receivedAt',
      'assetId',
      'cancelReason',
      'cancelledFrom',
      'version',
      'createdAt',
      'updatedAt',
    ],
  );
  // Only the version counter has a default; nothing else is filled in by the database.
  assert.deepEqual(
    columns.filter(column => column.column_default !== null).map(column => [column.column_name, column.defaultValue]),
    [['version', 0]],
  );
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  for (const statement of [
    'UPDATE "customerAssets" SET "assetTag" = id;',
    'ALTER TABLE "customerAssets" ADD COLUMN "extra" text NOT NULL;',
    'ALTER TABLE "customerAssets" DROP COLUMN "assetTag";',
    'ALTER TABLE "customerAssets" ALTER COLUMN "companyId" DROP NOT NULL;',
    'DROP INDEX customer_assets_owner_company;',
    'INSERT INTO "ticketFulfillment" ("ticketId") VALUES (1);',
  ])
    assert.throws(() => analyzeEvolutionSql(16, `${sql}\n${statement}`), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0017 adds only the unique serial index on equipment: no data, column or constraint change', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0017');
  assert.equal(artifacts.files.length, 18);
  const last = artifacts.files[17];
  assert.equal(last.tag, '0017_equipment_serial_unique');
  assert.equal(last.when, 1793912010000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(17, sql);
  assert.deepEqual(plan.indexes, [{ name: 'customer_assets_owner_serial', table: 'customerAssets' }]);
  assert.deepEqual(plan.additions, []);
  assert.deepEqual(plan.tables, []);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  // Same normalization as lib/client-equipment-model.ts and the duplicate check in lib/client-equipment.ts.
  assert.match(
    sql,
    /\("ownerId",\(upper\(regexp_replace\(btrim\(serial\),'\\s\+',' ','g'\)\)\)\) WHERE btrim\(serial\)<>''/,
  );
  for (const statement of [
    'UPDATE "customerAssets" SET serial = id;',
    'DELETE FROM "customerAssets" WHERE serial = \'\';',
    'ALTER TABLE "customerAssets" ALTER COLUMN serial DROP DEFAULT;',
    'DROP INDEX customer_assets_owner_tag;',
  ])
    assert.throws(() => analyzeEvolutionSql(17, `${sql}\n${statement}`), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0018 only widens the security audit action list: same name, every old action kept, two added', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0018');
  assert.equal(artifacts.files.length, 19);
  const last = artifacts.files[18];
  assert.equal(last.tag, '0018_security_audit_reset_actions');
  assert.equal(last.when, 1793912011000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(18, sql);
  assert.equal(plan.replacesAuditAction, true);
  assert.equal(plan.replacesAttachmentKind, false);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.deepEqual(plan.tables, []);
  assert.deepEqual(plan.additions, []);
  assert.deepEqual(plan.indexes, []);
  const list = text => /CHECK\(action IN \(([^)]*)\)\)/.exec(text)[1].split(','),
    before = list(artifacts.files[12].content.toString('utf8')),
    after = list(sql);
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(after.slice(before.length), ["'password_reset_link_created'", "'password_reset_completed'"]);
  const drop = 'ALTER TABLE "securityAudit" DROP CONSTRAINT security_audit_action;',
    add = sql.split('--> statement-breakpoint')[1];
  for (const statement of [
    drop,
    add,
    `${drop}\n${add.replace(",'password_reset_completed'", '')}`,
    `${drop}\n${add.replace("'password_verified',", '')}`,
    `${drop}\n${add.replace('security_audit_action CHECK', 'other_action CHECK')}`,
    `${drop}\n${add.replace('CHECK(action IN', 'CHECK("actorName" IN')}`,
    `${drop.replace('security_audit_action', 'security_audit_other')}\n${add}`,
    `${sql}\nALTER TABLE "securityAudit" DROP CONSTRAINT security_audit_action;`,
    `${sql}\nDELETE FROM "securityAudit";`,
    `${sql}\nDROP TRIGGER security_audit_immutable ON "securityAudit";`,
    'ALTER TABLE attachments DROP CONSTRAINT attachments_kind;',
  ])
    assert.throws(() => analyzeEvolutionSql(18, statement), MigrationOperatorError, statement);
  for (const index of [9, 12, 13, 17]) assert.throws(() => analyzeEvolutionSql(index, sql), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0019 adds only two nullable text columns to members: no default, backfill, constraint, index or data change', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0019');
  assert.equal(artifacts.files.length, 20);
  const last = artifacts.files[19];
  assert.equal(last.tag, '0019_member_contact_phone');
  assert.equal(last.when, 1793912012000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(19, sql);
  assert.deepEqual(
    plan.additions,
    ['phone', 'phoneConfirmedAt'].map(column_name => ({
      table: 'members',
      column_name,
      data_type: 'text',
      not_null: false,
      column_default: null,
      defaultValue: null,
    })),
  );
  assert.deepEqual([plan.tables, plan.indexes], [[], []]);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  assert.equal(plan.replacesAuditAction, false);
  // Still refused: a backfill, a NOT NULL column without default, a constraint, dropping or changing anything.
  for (const statement of [
    "UPDATE members SET phone = '+56 9 0000 0000';",
    'ALTER TABLE members ADD COLUMN "extra" text NOT NULL;',
    'ALTER TABLE members ADD CONSTRAINT members_phone CHECK (phone IS NOT NULL);',
    'ALTER TABLE members DROP COLUMN phone;',
    'ALTER TABLE members ALTER COLUMN email DROP NOT NULL;',
    'DROP INDEX members_owner_status;',
  ])
    assert.throws(() => analyzeEvolutionSql(19, `${sql}\n${statement}`), MigrationOperatorError, statement);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0020 creates two new empty tables for the form registration: no backfill, column change or destructive DDL', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0020');
  assert.equal(artifacts.files.length, 21);
  const last = artifacts.files[20];
  assert.equal(last.tag, '0020_form_access_requests');
  assert.equal(last.when, 1793912013000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(20, sql);
  assert.deepEqual(plan.additions, []);
  assert.deepEqual(
    plan.tables.map(table => table.name),
    ['accessRequestIntake', 'accessRequests'],
  );
  assert.deepEqual(
    plan.tables[0].columns.map(column => column.column_name),
    [
      'ownerId',
      'organizationId',
      'mode',
      'keyHash',
      'keyHint',
      'keyCreatedAt',
      'connectedBy',
      'createdAt',
      'updatedAt',
    ],
  );
  assert.deepEqual(
    plan.tables[1].columns.map(column => column.column_name),
    [
      'id',
      'ownerId',
      'organizationId',
      'source',
      'externalId',
      'name',
      'email',
      'phone',
      'jobTitle',
      'workType',
      'companyName',
      'companyId',
      'status',
      'memberId',
      'submittedAt',
      'decidedBy',
      'decidedAt',
      'version',
      'createdAt',
      'updatedAt',
    ],
  );
  // Registration starts off: only the mode and the version counter have defaults.
  assert.deepEqual(
    plan.tables.flatMap(table =>
      table.columns
        .filter(column => column.column_default !== null)
        .map(column => [column.column_name, column.defaultValue]),
    ),
    [
      ['mode', 'off'],
      ['version', 0],
    ],
  );
  assert.deepEqual(plan.indexes, [
    { name: 'access_request_intake_key', table: 'accessRequestIntake' },
    { name: 'access_requests_owner_external', table: 'accessRequests' },
    { name: 'access_requests_owner_status', table: 'accessRequests' },
  ]);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  assert.equal(plan.replacesAuditAction, false);
  for (const statement of [
    'INSERT INTO "accessRequestIntake" ("ownerId") VALUES (\'daybook\');',
    "UPDATE members SET status = 'invited';",
    'ALTER TABLE members ADD COLUMN "formRequest" text NOT NULL;',
    'ALTER TABLE members DROP COLUMN phone;',
    'DROP INDEX members_owner_status;',
  ])
    assert.throws(() => analyzeEvolutionSql(20, `${sql}\n${statement}`), MigrationOperatorError, statement);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0021 creates one new empty table for the company logo: no backfill, column change or destructive DDL', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0021');
  assert.equal(artifacts.files.length, 22);
  const last = artifacts.files[21];
  assert.equal(last.tag, '0021_workspace_logos');
  assert.equal(last.when, 1793912014000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(21, sql);
  assert.deepEqual(plan.additions, []);
  assert.deepEqual(
    plan.tables.map(table => table.name),
    ['workspaceLogos'],
  );
  assert.deepEqual(
    plan.tables[0].columns.map(column => column.column_name),
    ['ownerId', 'data', 'bytes', 'width', 'height', 'hash', 'updatedBy', 'createdAt', 'updatedAt'],
  );
  // No defaults: a workspace has no row until an administrator uploads a logo.
  assert.deepEqual(
    plan.tables[0].columns.filter(column => column.column_default !== null),
    [],
  );
  assert.deepEqual(plan.indexes, []);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  assert.equal(plan.replacesAuditAction, false);
  for (const statement of [
    'INSERT INTO "workspaceLogos" ("ownerId") VALUES (\'daybook\');',
    "UPDATE settings SET data = '{}';",
    'ALTER TABLE settings ADD COLUMN logo text NOT NULL;',
    'ALTER TABLE settings DROP COLUMN data;',
    'DROP TABLE "workspaceLogos";',
  ])
    assert.throws(() => analyzeEvolutionSql(21, `${sql}\n${statement}`), MigrationOperatorError, statement);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

test('0022 creates three new empty tables for the Centro de control campaigns: no backfill, column change or destructive DDL', async () => {
  const artifacts = await loadEvolutionMigrationArtifacts('0022');
  assert.equal(artifacts.files.length, 23);
  const last = artifacts.files[22];
  assert.equal(last.tag, '0022_control_campaigns');
  assert.equal(last.when, 1793912015000);
  const sql = last.content.toString('utf8'),
    plan = analyzeEvolutionSql(22, sql);
  assert.deepEqual(plan.additions, []);
  assert.deepEqual(
    plan.tables.map(table => table.name),
    ['controlCampaigns', 'controlCampaignRecipients', 'communicationOptOuts'],
  );
  // The only default is the counter; no switch or channel starts on by default.
  assert.deepEqual(
    plan.tables.flatMap(table =>
      table.columns.filter(column => column.column_default !== null).map(c => c.column_name),
    ),
    ['recipientCount'],
  );
  assert.equal(plan.indexes.length, 2);
  assert.equal(plan.replacesPushEndpoint, false);
  assert.equal(plan.replacesAttachmentKind, false);
  assert.equal(plan.replacesAuditAction, false);
  for (const statement of [
    'INSERT INTO "controlCampaigns" (id) VALUES (\'x\');',
    "UPDATE members SET status = 'revoked';",
    'ALTER TABLE members ADD COLUMN "optedOut" boolean NOT NULL;',
    'ALTER TABLE "mailOutbox" DROP COLUMN "payloadJson";',
    'DROP TABLE "controlCampaigns";',
  ])
    assert.throws(() => analyzeEvolutionSql(22, `${sql}\n${statement}`), MigrationOperatorError, statement);
  assert.throws(() => analyzeEvolutionSql(24, sql), MigrationOperatorError);
});

const sql0023 = latest.files[23].content.toString('utf8');
const rejects0023 = async (client, options, code) => {
  await assert.rejects(
    runEvolutionMigrationOperator(client, { through: '0023', ...options }),
    error => error.operatorCode === code,
    code,
  );
};
/** A database where 0023 has just been applied through the operator, on the fixture. */
async function applied0023() {
  const client = new FixtureClient({ applied: 23 });
  assert.equal((await runEvolutionMigrationOperator(client, { mode: 'apply', through: '0023' })).migration, 'applied');
  return client;
}
const memberConstraint = (state, name) =>
  state.constraints.find(row => row.table_name === 'members' && row.constraint_name === name);

test('0023 is pinned to its reviewed hash and journal date, after 0022', async t => {
  const last = latest.files[23];
  assert.equal(last.tag, '0023_member_attributes');
  assert.equal(last.when, 1793912016000);
  assert.equal(hash(last.content), REVIEWED_EVOLUTION_MIGRATIONS[16].hash);
  assert.equal(REVIEWED_EVOLUTION_MIGRATIONS[16].tag, '0023_member_attributes');
  // One changed byte, or one more statement, in 0023 stops before any database query.
  for (const change of [
    content => Buffer.from(content.toString('utf8').replace("'high'", "'vip'")),
    content => Buffer.concat([content, Buffer.from('\n')]),
    content =>
      Buffer.from(
        content
          .toString('utf8')
          .replace(' NOT VALID;\n--> statement-breakpoint\n--', ';\n--> statement-breakpoint\n--'),
      ),
  ]) {
    const directory = await artifactFolder(
      t,
      artifacts => {
        artifacts.files[23].content = change(artifacts.files[23].content);
      },
      () => loadEvolutionMigrationArtifacts('0023'),
    );
    await assert.rejects(
      loadEvolutionMigrationArtifacts('0023', directory),
      error => error.operatorCode === 'migration_source_hash_mismatch',
    );
  }
  const tampered = await loadEvolutionMigrationArtifacts('0023'),
    untouched = new FixtureClient({ applied: 23 });
  tampered.files[23].content = Buffer.from(sql0023.replace('<= 160', '<= 1600'));
  await assert.rejects(
    runEvolutionMigrationOperator(untouched, { mode: 'apply', through: '0023', artifacts: tampered }),
    error => error.operatorCode === 'migration_source_hash_mismatch',
  );
  assert.equal(untouched.queries.length, 0);
  // 0022 alone is still a valid target and does not read 0023.
  assert.equal((await loadEvolutionMigrationArtifacts('0022')).files.length, 23);
});

test('0023 grammar: one new empty table, four additive columns, two indexes and exactly three NOT VALID constraints', () => {
  const plan = analyzeEvolutionSql(23, sql0023);
  assert.deepEqual(
    plan.tables.map(table => table.name),
    ['memberAreas'],
  );
  assert.deepEqual(
    plan.tables[0].columns.map(item => [item.column_name, item.data_type, item.not_null, item.defaultValue]),
    [
      ['id', 'text', true, null],
      ['ownerId', 'text', true, null],
      ['name', 'text', true, null],
      ['archived', 'boolean', true, false],
      ['version', 'integer', true, 0],
      ['createdAt', 'text', true, null],
      ['updatedAt', 'text', true, null],
    ],
  );
  assert.deepEqual(plan.additions, [
    {
      table: 'members',
      column_name: 'userTier',
      data_type: 'text',
      not_null: true,
      column_default: "'normal'::text",
      defaultValue: 'normal',
    },
    ...['jobTitle', 'areaId'].map(column_name => ({
      table: 'members',
      column_name,
      data_type: 'text',
      not_null: false,
      column_default: null,
      defaultValue: null,
    })),
    {
      table: 'securityAudit',
      column_name: 'detailJson',
      data_type: 'text',
      not_null: false,
      column_default: null,
      defaultValue: null,
    },
  ]);
  assert.deepEqual(plan.indexes, [
    { name: 'member_areas_active_name', table: 'memberAreas' },
    { name: 'member_areas_owner', table: 'memberAreas' },
  ]);
  assert.deepEqual(plan.constraints, [
    { table: 'members', name: 'members_user_tier' },
    { table: 'members', name: 'members_job_title_length' },
    { table: 'members', name: 'members_area_owner' },
  ]);
  assert.equal(plan.catalog, MEMBER_ATTRIBUTES_CATALOG);
  assert.equal(plan.replacesPushEndpoint || plan.replacesAttachmentKind || plan.replacesAuditAction, false);
  // The reviewed catalog: three NOT VALID constraints on members; memberAreas fully pinned, every constraint validated.
  assert.deepEqual(
    MEMBER_ATTRIBUTES_CATALOG.constraints.map(item => [item.table, item.name, item.type, item.validated]),
    [
      ['memberAreas', 'memberAreas_pkey', 'p', true],
      ['memberAreas', 'memberAreas_ownerId_fkey', 'f', true],
      ['memberAreas', 'member_areas_id_owner', 'u', true],
      ['memberAreas', 'member_areas_name_length', 'c', true],
      ['memberAreas', 'member_areas_version', 'c', true],
      ['members', 'members_user_tier', 'c', false],
      ['members', 'members_job_title_length', 'c', false],
      ['members', 'members_area_owner', 'f', false],
    ],
  );
  assert.ok(
    MEMBER_ATTRIBUTES_CATALOG.constraints
      .filter(item => !item.validated)
      .every(item => item.definition.endsWith(' NOT VALID')),
  );
  assert.ok(Object.isFrozen(MEMBER_ATTRIBUTES_CATALOG.constraints[7]));
});

test('0023 grammar refuses any other constraint, index, table, VALIDATE or destructive DDL', () => {
  const fk =
      'ALTER TABLE members ADD CONSTRAINT members_area_owner FOREIGN KEY ("areaId", "ownerId") REFERENCES "memberAreas" (id, "ownerId") NOT VALID;',
    tier = `ALTER TABLE members ADD CONSTRAINT members_user_tier CHECK ("userTier" IN ('low','normal','high')) NOT VALID;`,
    title =
      'ALTER TABLE members ADD CONSTRAINT members_job_title_length CHECK (char_length("jobTitle") <= 160) NOT VALID;';
  assert.ok(sql0023.includes(fk) && sql0023.includes(tier) && sql0023.includes(title));
  const cases = [
    // A foreign key that points to another table, to other columns, without NOT VALID or with another action.
    [
      sql0023.replace(fk, fk.replace('REFERENCES "memberAreas" (id', 'REFERENCES organizations (id')),
      'unexpected_member_constraint',
    ],
    [
      sql0023.replace(fk, fk.replace('REFERENCES "memberAreas"', 'REFERENCES "controlCampaigns"')),
      'unexpected_member_constraint',
    ],
    [
      sql0023.replace(
        fk,
        fk.replace('"memberAreas" (id, "ownerId")', '"memberAreas" (id)').replace(', "ownerId")', ')'),
      ),
      'unexpected_member_constraint',
    ],
    [sql0023.replace(fk, fk.replace(' NOT VALID;', ';')), 'unexpected_member_constraint'],
    [sql0023.replace(fk, fk.replace(' NOT VALID;', ' ON DELETE CASCADE NOT VALID;')), 'unexpected_member_constraint'],
    [sql0023.replace(fk, fk.replace(' NOT VALID;', ' MATCH FULL NOT VALID;')), 'unexpected_member_constraint'],
    [sql0023.replace(fk, fk.replace(' NOT VALID;', ' DEFERRABLE NOT VALID;')), 'unexpected_member_constraint'],
    // A CHECK with another list of values, another limit, another name or without NOT VALID.
    [sql0023.replace(tier, tier.replace("'high')", "'high','vip')")), 'unexpected_member_constraint'],
    [
      sql0023.replace(tier, tier.replace("('low','normal','high')", "('low','normal')")),
      'unexpected_member_constraint',
    ],
    [sql0023.replace(tier, tier.replace(' NOT VALID;', ';')), 'unexpected_member_constraint'],
    [sql0023.replace(title, title.replace('<= 160', '<= 1600')), 'unexpected_member_constraint'],
    [
      sql0023.replace(title, title.replace('members_job_title_length', 'members_job_title')),
      'unexpected_member_constraint',
    ],
    // The same reviewed constraint twice.
    [`${sql0023}\n${tier}`, 'unexpected_member_constraint'],
    // A constraint on another table.
    [`${sql0023}\n${tier.replace('ALTER TABLE members', 'ALTER TABLE "securityAudit"')}`, 'unsupported_evolution_ddl'],
    // An unexpected VALIDATE, now or of an existing constraint.
    [`${sql0023}\nALTER TABLE members VALIDATE CONSTRAINT members_user_tier;`, 'unsupported_evolution_ddl'],
    [`${sql0023}\nALTER TABLE members VALIDATE CONSTRAINT members_area_owner;`, 'unsupported_evolution_ddl'],
    // Another index, an index on members or an index with another definition.
    [`${sql0023}\nCREATE INDEX members_area ON members ("areaId", "ownerId");`, 'unexpected_evolution_index'],
    [sql0023.replace('lower(name)) WHERE NOT archived', 'name) WHERE NOT archived'), 'unexpected_evolution_index'],
    [
      sql0023.replace('CREATE UNIQUE INDEX member_areas_active_name', 'CREATE INDEX member_areas_active_name'),
      'unexpected_evolution_index',
    ],
    [sql0023.replace('("ownerId", archived, name, id)', '("ownerId", name)'), 'unexpected_evolution_index'],
    // Another table, a changed default for existing people, destructive DDL or data.
    [`${sql0023}\nCREATE TABLE "memberTiers" (id text PRIMARY KEY);`, 'unsupported_evolution_ddl'],
    [sql0023.replace("DEFAULT 'normal'", "DEFAULT 'high'"), 'unsafe_evolution_activation_default'],
    [`${sql0023}\nALTER TABLE members DROP CONSTRAINT members_user_tier;`, 'destructive_evolution_ddl'],
    [`${sql0023}\nUPDATE members SET "userTier" = 'high';`, 'unsupported_evolution_ddl'],
    [`${sql0023}\nDELETE FROM "securityAudit";`, 'unsupported_evolution_ddl'],
  ];
  for (const [statement, code] of cases)
    assert.throws(
      () => analyzeEvolutionSql(23, statement),
      error => error.operatorCode === code,
      `${code}: ${statement.slice(-160)}`,
    );
  // Only 0023 may add these constraints; 0023 is not valid under another index.
  for (const index of [9, 18, 19, 22, 24])
    assert.throws(() => analyzeEvolutionSql(index, sql0023), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(22, tier), MigrationOperatorError);
});

test('0023 from 0022: audit shows it pending, dry-run leaves nothing, apply creates exactly the reviewed catalog', async () => {
  const client = new FixtureClient({ applied: 23 });
  const audit = await runEvolutionMigrationOperator(client, { through: '0023' });
  assert.deepEqual([audit.migration, audit.pendingMigrations], ['pending', ['0023_member_attributes']]);
  const dry = await runEvolutionMigrationOperator(client, { mode: 'dry-run', through: '0023' });
  assert.equal(dry.migration, 'would_apply');
  assert.deepEqual(client.state, client.initial);
  const report = await runEvolutionMigrationOperator(client, { mode: 'apply', through: '0023' });
  assert.deepEqual(
    [report.migration, report.committed, report.appliedMigrations],
    ['applied', true, ['0023_member_attributes']],
  );
  assert.deepEqual(report.newState, [
    { subject: 'memberAreas', invalid: '0' },
    { subject: 'members.areaId', invalid: '0' },
    { subject: 'members.jobTitle', invalid: '0' },
    { subject: 'members.userTier', invalid: '0' },
    { subject: 'securityAudit.detailJson', invalid: '0' },
  ]);
  assert.equal(client.state.journal.length, 24);
  assert.equal(client.state.tables.members.rows[0].userTier, 'normal');
  for (const name of ['members_user_tier', 'members_job_title_length', 'members_area_owner'])
    assert.equal(memberConstraint(client.state, name).validated, false);
  // The post-apply audit verifies the reviewed catalog again, without DDL or commit.
  client.queries = [];
  const after = await runEvolutionMigrationOperator(client, { through: '0023' });
  assert.equal(after.migration, 'already_applied_no_changes');
  assert.equal(
    client.queries.some(({ sql }) => /^\s*(CREATE|ALTER|INSERT|UPDATE|DELETE|SAVEPOINT|COMMIT|LOCK)\b/i.test(sql)),
    false,
  );
  // PostgreSQL 18 lists NOT NULL as constraints (contype n): they are columns, already checked as such.
  client.state.constraints.push({
    ...constraintRow(MEMBER_ATTRIBUTES_CATALOG.constraints[0]),
    constraint_name: 'memberAreas_id_not_null',
    type: 'n',
    definition: 'NOT NULL id',
  });
  assert.equal(
    (await runEvolutionMigrationOperator(client, { through: '0023' })).migration,
    'already_applied_no_changes',
  );
  // 0022 as the target refuses a database that already has 0023.
  await assert.rejects(
    runEvolutionMigrationOperator(client, { through: '0022' }),
    error => error.operatorCode === 'unexpected_database_journal_length',
  );
});

test('0022 and 0023 together from 0021 (--through=0023): one transaction, and a failure in 0023 also reverts 0022', async () => {
  const client = new FixtureClient({ applied: 22 });
  const audit = await runEvolutionMigrationOperator(client, { through: '0023' });
  assert.deepEqual(audit.pendingMigrations, ['0022_control_campaigns', '0023_member_attributes']);
  const report = await runEvolutionMigrationOperator(client, { mode: 'apply', through: '0023' });
  assert.deepEqual(report.appliedMigrations, ['0022_control_campaigns', '0023_member_attributes']);
  assert.equal(client.commits, 1);
  assert.ok(client.state.tables.controlCampaigns && client.state.tables.memberAreas);
  for (const fail of [
    sql => /ADD CONSTRAINT members_area_owner/.test(sql),
    sql => /ALTER TABLE members ADD COLUMN "userTier"/.test(sql),
  ]) {
    // The lock timeout (55P03) is the realistic failure: members is in use by a long transaction.
    const failing = new FixtureClient({ applied: 22, fail });
    await assert.rejects(
      runEvolutionMigrationOperator(failing, { mode: 'apply', through: '0023' }),
      error => evolutionFailureReport(error).code === '55P03',
    );
    assert.equal(failing.commits, 0);
    assert.deepEqual(failing.state, failing.initial);
    assert.equal(failing.state.journal.length, 22);
    assert.equal(failing.state.tables.controlCampaigns, undefined);
  }
});

test('post-apply audit detects a missing, changed, validated or extra 0023 constraint, index or column', async () => {
  const cases = [
    [
      state => state.constraints.splice(state.constraints.indexOf(memberConstraint(state, 'members_area_owner')), 1),
      'evolution_constraint_missing',
    ],
    [
      state => state.constraints.splice(state.constraints.indexOf(memberConstraint(state, 'members_user_tier')), 1),
      'evolution_constraint_missing',
    ],
    [
      state =>
        state.constraints.splice(
          state.constraints.findIndex(row => row.constraint_name === 'member_areas_id_owner'),
          1,
        ),
      'evolution_constraint_missing',
    ],
    // VALIDATE CONSTRAINT run by hand: PostgreSQL drops « NOT VALID» from the definition and sets convalidated.
    [
      state => {
        const row = memberConstraint(state, 'members_user_tier');
        row.validated = true;
        row.definition = row.definition.replace(' NOT VALID', '');
      },
      'unexpected_evolution_constraint_validation',
    ],
    [
      state => {
        const row = memberConstraint(state, 'members_area_owner');
        row.validated = true;
        row.definition = row.definition.replace(' NOT VALID', '');
      },
      'unexpected_evolution_constraint_validation',
    ],
    [
      state => {
        memberConstraint(state, 'members_area_owner').definition =
          'FOREIGN KEY ("areaId", "ownerId") REFERENCES organizations(id, "ownerId") NOT VALID';
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        memberConstraint(state, 'members_area_owner').definition =
          'FOREIGN KEY ("areaId", "ownerId") REFERENCES "memberAreas"(id, "ownerId") ON DELETE CASCADE NOT VALID';
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        memberConstraint(state, 'members_area_owner').deferrable = true;
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        memberConstraint(state, 'members_user_tier').definition =
          "CHECK (\"userTier\" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'vip'::text])) NOT VALID";
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        memberConstraint(state, 'members_job_title_length').type = 'f';
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        state.constraints.find(row => row.constraint_name === 'member_areas_name_length').definition =
          'CHECK (char_length(name) >= 0 AND char_length(name) <= 80)';
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        state.constraints.push({
          ...memberConstraint(state, 'members_user_tier'),
          table_name: 'memberAreas',
          constraint_name: 'member_areas_extra',
          validated: true,
          definition: 'CHECK (true)',
        });
      },
      'unexpected_evolution_constraint',
    ],
    [
      state =>
        state.indexes.splice(
          state.indexes.findIndex(row => row.indexname === 'member_areas_owner'),
          1,
        ),
      'evolution_index_missing',
    ],
    [
      state =>
        state.indexes.splice(
          state.indexes.findIndex(row => row.indexname === 'memberAreas_pkey'),
          1,
        ),
      'evolution_index_missing',
    ],
    [
      state => {
        state.indexes.find(row => row.indexname === 'member_areas_active_name').indexdef =
          'CREATE UNIQUE INDEX member_areas_active_name ON public."memberAreas" USING btree ("ownerId", lower(name))';
      },
      'evolution_index_definition_mismatch',
    ],
    [
      state => {
        state.indexes.push({
          indexname: 'member_areas_extra',
          tablename: 'memberAreas',
          indexdef: 'CREATE INDEX member_areas_extra ON public."memberAreas" USING btree (name)',
        });
      },
      'unexpected_evolution_index',
    ],
    [
      state => {
        state.tables.members.columns.find(row => row.column_name === 'userTier').column_default = "'high'::text";
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        state.tables.securityAudit.columns.find(row => row.column_name === 'detailJson').data_type = 'jsonb';
      },
      // securityAudit was created by 0012: its full column list, additions included, is checked as one table.
      'evolution_table_schema_mismatch',
    ],
    [
      state => {
        state.tables.memberAreas.columns.find(row => row.column_name === 'archived').column_default = 'true';
      },
      'evolution_table_schema_mismatch',
    ],
  ];
  for (const [change, code] of cases) {
    const client = await applied0023();
    change(client.state);
    await rejects0023(client, {}, code);
    // The write modes run the same checks before doing anything.
    client.queries = [];
    await rejects0023(client, { mode: 'dry-run' }, code);
    assert.equal(client.commits, 1);
  }
});

test('0023 apply: an extra, missing, validated or changed object, or a backfill, aborts before commit', async () => {
  const cases = [
    [
      state => state.constraints.splice(state.constraints.indexOf(memberConstraint(state, 'members_area_owner')), 1),
      'evolution_constraint_missing',
    ],
    [
      state => {
        memberConstraint(state, 'members_job_title_length').validated = true;
      },
      'unexpected_evolution_constraint_validation',
    ],
    [
      state => {
        memberConstraint(state, 'members_area_owner').definition =
          'FOREIGN KEY ("areaId", "ownerId") REFERENCES "controlCampaigns"(id, "ownerId") NOT VALID';
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        state.constraints.push({
          ...memberConstraint(state, 'members_user_tier'),
          constraint_name: 'members_extra',
          definition: 'CHECK (true) NOT VALID',
        });
      },
      'unexpected_evolution_constraint',
    ],
    [
      state => {
        state.constraints.push({
          ...memberConstraint(state, 'members_user_tier'),
          table_name: 'securityAudit',
          constraint_name: 'security_audit_detail',
          definition: 'CHECK (true) NOT VALID',
        });
      },
      'unexpected_evolution_constraint',
    ],
    [
      state => {
        state.indexes.push({
          indexname: 'members_area',
          tablename: 'members',
          indexdef: 'CREATE INDEX members_area ON public.members USING btree ("areaId")',
        });
      },
      'unexpected_evolution_index',
    ],
    [
      state => {
        state.indexes.find(row => row.indexname === 'member_areas_owner').indexdef =
          'CREATE INDEX member_areas_owner ON public."memberAreas" USING btree ("ownerId")';
      },
      'evolution_index_definition_mismatch',
    ],
    [
      state => {
        state.tables.members.columns.find(row => row.column_name === 'jobTitle').not_null = true;
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        state.tables.members.rows[0].userTier = 'high';
      },
      'unexpected_evolution_backfill',
    ],
    [
      state => {
        state.tables.memberAreas.rows.push({ id: 'area', ownerId: 'fictional-owner', name: 'Área ficticia' });
      },
      'unexpected_evolution_backfill',
    ],
  ];
  for (const [afterMigration, code] of cases) {
    const client = new FixtureClient({ applied: 23, afterMigration });
    await rejects0023(client, { mode: 'apply' }, code);
    assert.equal(client.commits, 0);
    assert.deepEqual(client.state, client.initial);
  }
});

test('0023 partial schema: a reviewed constraint or index name that already exists stops before migrating', async () => {
  for (const change of [
    state => {
      state.constraints.push(constraintRow(MEMBER_ATTRIBUTES_CATALOG.constraints.at(-1)));
    },
    state => {
      state.constraints.push({ ...constraintRow(MEMBER_ATTRIBUTES_CATALOG.constraints[5]), validated: true });
    },
    state => {
      state.indexes.push({
        indexname: 'member_areas_owner',
        tablename: 'members',
        indexdef: 'CREATE INDEX member_areas_owner ON public.members USING btree (id)',
      });
    },
    state => {
      state.tables.members.columns.push(column('members', 'userTier', state.tables.members.columns.length + 1));
    },
    state => {
      state.tables.memberAreas = { rows: [], columns: [column('memberAreas', 'id', 1)] };
    },
  ]) {
    for (const mode of ['audit', 'dry-run', 'apply']) {
      const client = new FixtureClient({ applied: 23 });
      change(client.state);
      const before = clone(client.state);
      await rejects0023(client, { mode }, 'partial_evolution_schema_without_journal');
      assert.equal(
        client.queries.some(({ sql }) => /^\s*(CREATE|ALTER|INSERT|SAVEPOINT)\b/i.test(sql)),
        false,
      );
      assert.deepEqual(client.state, before);
    }
  }
});

test('every mode sets lock_timeout=3s right after BEGIN, the migrator runs inside that one transaction, nothing resets it', async () => {
  for (const [applied, target] of [
    [undefined, through],
    [24, '0024'],
  ])
    for (const mode of ['audit', 'dry-run', 'apply']) {
      const client = new FixtureClient(applied ? { applied } : {});
      await runEvolutionMigrationOperator(client, { mode, through: target });
      const sqls = client.queries.map(({ sql }) => sql.trim()),
        label = `${mode} --through=${target}`;
      // BEGIN, then the timeouts, before any catalog read, advisory lock, LOCK TABLE or DDL.
      assert.match(sqls[0], /^BEGIN ISOLATION LEVEL /, label);
      assert.match(
        sqls[1],
        /^SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='45s'; SET LOCAL idle_in_transaction_session_timeout='60s';/,
        label,
      );
      // No other statement changes or resets a timeout, and SET LOCAL ends with the transaction (no session SET).
      assert.equal(
        sqls.slice(2).some(sql => /lock_timeout|statement_timeout|\bRESET\b|^SET (?!LOCAL )/i.test(sql)),
        false,
        label,
      );
      // One outer transaction: the migrator's BEGIN/COMMIT become a savepoint, so its DDL inherits the lock_timeout.
      assert.equal(sqls.filter(sql => /^(BEGIN|START TRANSACTION)\b/i.test(sql)).length, 1, label);
      assert.equal(sqls.filter(sql => /^(COMMIT|ROLLBACK)$/.test(sql)).length, 1, label);
      const ddl = sqls.findIndex(sql =>
        /^(?:--[^\n]*\n\s*)*(ALTER|CREATE) (TABLE|UNIQUE INDEX|INDEX) (?!IF NOT EXISTS)/.test(sql),
      );
      if (mode === 'audit') assert.equal(ddl, -1, label);
      else {
        assert.ok(ddl > sqls.findIndex(sql => sql.startsWith('LOCK TABLE public.')), label);
        assert.ok(
          sqls.slice(1, ddl).every(sql => !/^(COMMIT|ROLLBACK)$/.test(sql)),
          label,
        );
      }
    }
});

const sql0024 = latest.files[24].content.toString('utf8');
const rejects0024 = async (client, options, code) => {
  await assert.rejects(
    runEvolutionMigrationOperator(client, { through: '0024', ...options }),
    error => error.operatorCode === code,
    code,
  );
};
/** A database where 0024 has just been applied through the operator, on the fixture. */
async function applied0024() {
  const client = new FixtureClient({ applied: 24 });
  assert.equal((await runEvolutionMigrationOperator(client, { mode: 'apply', through: '0024' })).migration, 'applied');
  return client;
}
const ticketConstraint = (state, name) =>
  state.constraints.find(
    row => ['tickets', 'ticketSlaOutcomes'].includes(row.table_name) && row.constraint_name === name,
  );
const ticketColumn = (state, table, name) => state.tables[table].columns.find(row => row.column_name === name);
/** As pg_get_constraintdef(oid, true) shows them on PostgreSQL 17 (the AND keeps its operands in parentheses). */
const PRIORITY_DEFINITIONS = {
  tickets_priority_source: `CHECK ("prioritySource" = ANY (ARRAY['default'::text, 'tier'::text, 'manual'::text])) NOT VALID`,
  tickets_requester_tier: `CHECK ("requesterTier" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])) NOT VALID`,
  ticket_sla_outcomes_priorities: `CHECK (("initialPriority" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])) AND ("finalPriority" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))) NOT VALID`,
};
const statement0024 = {
  ticketColumns: `ALTER TABLE tickets ADD COLUMN "prioritySource" text NOT NULL DEFAULT 'default', ADD COLUMN "requesterTier" text, ADD COLUMN "requesterJobTitle" text, ADD COLUMN "requesterAreaId" text, ADD COLUMN "requesterAreaName" text;`,
  source: `ALTER TABLE tickets ADD CONSTRAINT tickets_priority_source CHECK ("prioritySource" IN ('default','tier','manual')) NOT VALID;`,
  tier: `ALTER TABLE tickets ADD CONSTRAINT tickets_requester_tier CHECK ("requesterTier" IN ('low','normal','high')) NOT VALID;`,
  outcomeColumns: 'ALTER TABLE "ticketSlaOutcomes" ADD COLUMN "initialPriority" text, ADD COLUMN "finalPriority" text;',
  priorities: `ALTER TABLE "ticketSlaOutcomes" ADD CONSTRAINT ticket_sla_outcomes_priorities CHECK ("initialPriority" IN ('low','normal','high','urgent') AND "finalPriority" IN ('low','normal','high','urgent')) NOT VALID;`,
};

test('0024 is pinned to its reviewed hash and journal date, after 0023: one changed byte stops before any query', async t => {
  assert.equal(latest.files.length, 25);
  const last = latest.files[24];
  assert.deepEqual([last.tag, last.when], ['0024_ticket_priority_source', 1793912017000]);
  assert.equal(hash(last.content), '2f03d27c3f26fb0f815fec58e36eced462f3992d95a6265eb7b56eae1e155b4a');
  assert.deepEqual(REVIEWED_EVOLUTION_MIGRATIONS.at(-1), {
    tag: '0024_ticket_priority_source',
    when: 1793912017000,
    hash: '2f03d27c3f26fb0f815fec58e36eced462f3992d95a6265eb7b56eae1e155b4a',
  });
  for (const change of [
    content => Buffer.from(content.toString('utf8').replace("'manual'", "'forced'")),
    content => Buffer.concat([content, Buffer.from('\n')]),
    content => Buffer.from(content.toString('utf8').replace(' NOT VALID;', ';')),
  ]) {
    const directory = await artifactFolder(
      t,
      artifacts => {
        artifacts.files[24].content = change(artifacts.files[24].content);
      },
      () => loadEvolutionMigrationArtifacts('0024'),
    );
    await assert.rejects(
      loadEvolutionMigrationArtifacts('0024', directory),
      error => error.operatorCode === 'migration_source_hash_mismatch',
    );
  }
  // Tampered in memory, even with a hash field that matches the tampered bytes: the pin decides, before any query.
  for (const rehash of [false, true]) {
    const tampered = await loadEvolutionMigrationArtifacts('0024'),
      untouched = new FixtureClient({ applied: 24 });
    tampered.files[24].content = Buffer.from(sql0024.replace("'urgent')) NOT VALID;", "'urgent'));"));
    if (rehash) tampered.files[24].hash = hash(tampered.files[24].content);
    await assert.rejects(
      runEvolutionMigrationOperator(untouched, { mode: 'apply', through: '0024', artifacts: tampered }),
      error => error.operatorCode === 'migration_source_hash_mismatch',
    );
    assert.equal(untouched.queries.length, 0);
  }
  // 0023 alone is still a valid target and does not read 0024.
  assert.equal((await loadEvolutionMigrationArtifacts('0023')).files.length, 24);
});

test('0024 grammar: five ticket columns, two outcome columns and exactly three NOT VALID CHECKs, nothing else', () => {
  const plan = analyzeEvolutionSql(24, sql0024),
    nullable = table => column_name => ({
      table,
      column_name,
      data_type: 'text',
      not_null: false,
      column_default: null,
      defaultValue: null,
    });
  assert.deepEqual(plan.tables, []);
  assert.deepEqual(plan.indexes, []);
  assert.deepEqual(plan.additions, [
    {
      table: 'tickets',
      column_name: 'prioritySource',
      data_type: 'text',
      not_null: true,
      column_default: "'default'::text",
      defaultValue: 'default',
    },
    ...['requesterTier', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'].map(nullable('tickets')),
    ...['initialPriority', 'finalPriority'].map(nullable('ticketSlaOutcomes')),
  ]);
  assert.deepEqual(plan.constraints, [
    { table: 'tickets', name: 'tickets_priority_source' },
    { table: 'tickets', name: 'tickets_requester_tier' },
    { table: 'ticketSlaOutcomes', name: 'ticket_sla_outcomes_priorities' },
  ]);
  assert.equal(plan.catalog, TICKET_PRIORITY_SOURCE_CATALOG);
  assert.equal(plan.replacesPushEndpoint || plan.replacesAttachmentKind || plan.replacesAuditAction, false);
  // The whole file creates the whole catalog.
  assert.equal(analyzeReviewedEvolutionFile(24, sql0024).catalog, TICKET_PRIORITY_SOURCE_CATALOG);
  // The reviewed catalog, literally: three NOT VALID CHECKs, seven columns, no index, no new table.
  const catalog = TICKET_PRIORITY_SOURCE_CATALOG;
  assert.deepEqual(
    catalog.constraints.map(item => [item.table, item.name, item.type, item.validated, item.definition]),
    [
      ['tickets', 'tickets_priority_source', 'c', false, PRIORITY_DEFINITIONS.tickets_priority_source],
      ['tickets', 'tickets_requester_tier', 'c', false, PRIORITY_DEFINITIONS.tickets_requester_tier],
      [
        'ticketSlaOutcomes',
        'ticket_sla_outcomes_priorities',
        'c',
        false,
        PRIORITY_DEFINITIONS.ticket_sla_outcomes_priorities,
      ],
    ],
  );
  assert.deepEqual(
    catalog.columns.map(item => [item.table, item.column_name, item.data_type, item.not_null, item.column_default]),
    [
      ['tickets', 'prioritySource', 'text', true, "'default'::text"],
      ['tickets', 'requesterTier', 'text', false, null],
      ['tickets', 'requesterJobTitle', 'text', false, null],
      ['tickets', 'requesterAreaId', 'text', false, null],
      ['tickets', 'requesterAreaName', 'text', false, null],
      ['ticketSlaOutcomes', 'initialPriority', 'text', false, null],
      ['ticketSlaOutcomes', 'finalPriority', 'text', false, null],
    ],
  );
  assert.deepEqual([catalog.createdTables, catalog.indexes], [[], []]);
  assert.deepEqual(catalog.guardedTables, ['tickets', 'ticketSlaOutcomes']);
  for (const value of [catalog, catalog.columns, catalog.constraints, catalog.columns[0], catalog.constraints[2]])
    assert.ok(Object.isFrozen(value));
});

test('0024 grammar refuses another CHECK list, a CHECK without NOT VALID, VALIDATE, an FK, another column type or default', () => {
  const { ticketColumns, source, tier, outcomeColumns, priorities } = statement0024;
  for (const statement of Object.values(statement0024)) assert.ok(sql0024.includes(statement), statement);
  const cases = [
    // A CHECK with another list of values, or OR instead of AND.
    [sql0024.replace(source, source.replace("'manual')", "'manual','forced')")), 'unexpected_ticket_constraint'],
    [
      sql0024.replace(source, source.replace("('default','tier','manual')", "('tier','manual')")),
      'unexpected_ticket_constraint',
    ],
    [sql0024.replace(tier, tier.replace("'high')", "'high','vip')")), 'unexpected_ticket_constraint'],
    [
      sql0024.replace(priorities, priorities.replace("'high','urgent') AND", "'high') AND")),
      'unexpected_ticket_constraint',
    ],
    [sql0024.replace(priorities, priorities.replace(' AND ', ' OR ')), 'unexpected_ticket_constraint'],
    // A CHECK without NOT VALID (it would scan the large tables under ACCESS EXCLUSIVE).
    [sql0024.replace(source, source.replace(' NOT VALID;', ';')), 'unexpected_ticket_constraint'],
    [sql0024.replace(tier, tier.replace(' NOT VALID;', ';')), 'unexpected_ticket_constraint'],
    [sql0024.replace(priorities, priorities.replace(' NOT VALID;', ';')), 'unexpected_ticket_constraint'],
    // Another name, another table, the same constraint twice.
    [sql0024.replace(tier, tier.replace('tickets_requester_tier', 'tickets_tier')), 'unexpected_ticket_constraint'],
    [
      `${sql0024}\n${tier.replace('ALTER TABLE tickets', 'ALTER TABLE "ticketSlaOutcomes"')}`,
      'unexpected_ticket_constraint',
    ],
    [`${sql0024}\n${tier.replace('ALTER TABLE tickets', 'ALTER TABLE members')}`, 'unexpected_ticket_constraint'],
    [`${sql0024}\n${source}`, 'unexpected_ticket_constraint'],
    // A foreign key: as a constraint, or inline in the column definition.
    [
      `${sql0024}\nALTER TABLE tickets ADD CONSTRAINT tickets_requester_area FOREIGN KEY ("requesterAreaId") REFERENCES "memberAreas" (id) NOT VALID;`,
      'unexpected_ticket_constraint',
    ],
    [
      sql0024.replace(
        'ADD COLUMN "requesterAreaId" text,',
        'ADD COLUMN "requesterAreaId" text REFERENCES "memberAreas" (id),',
      ),
      'unexpected_evolution_column',
    ],
    // An unexpected VALIDATE.
    [`${sql0024}\nALTER TABLE tickets VALIDATE CONSTRAINT tickets_priority_source;`, 'unsupported_evolution_ddl'],
    [
      `${sql0024}\nALTER TABLE "ticketSlaOutcomes" VALIDATE CONSTRAINT ticket_sla_outcomes_priorities;`,
      'unsupported_evolution_ddl',
    ],
    // A column with another type, another default, another nullability; another column; a column elsewhere; twice.
    [
      sql0024.replace('ADD COLUMN "requesterAreaId" text,', 'ADD COLUMN "requesterAreaId" integer,'),
      'unexpected_evolution_column',
    ],
    [
      sql0024.replace('ADD COLUMN "finalPriority" text;', 'ADD COLUMN "finalPriority" boolean;'),
      'unexpected_evolution_column',
    ],
    [sql0024.replace("DEFAULT 'default'", "DEFAULT 'tier'"), 'unexpected_evolution_column'],
    [sql0024.replace("NOT NULL DEFAULT 'default'", "DEFAULT 'default'"), 'unexpected_evolution_column'],
    [
      sql0024.replace('ADD COLUMN "requesterTier" text,', `ADD COLUMN "requesterTier" text DEFAULT 'normal',`),
      'unexpected_evolution_column',
    ],
    [
      sql0024.replace(
        'ADD COLUMN "initialPriority" text,',
        `ADD COLUMN "initialPriority" text NOT NULL DEFAULT 'normal',`,
      ),
      'unexpected_evolution_column',
    ],
    [
      sql0024.replace(
        'ADD COLUMN "requesterAreaName" text;',
        'ADD COLUMN "requesterAreaName" text, ADD COLUMN "requesterPhone" text;',
      ),
      'unexpected_evolution_column',
    ],
    [`${sql0024}\nALTER TABLE members ADD COLUMN "ticketTier" text;`, 'unexpected_evolution_column'],
    [sql0024.replace(outcomeColumns, `${outcomeColumns}\n${outcomeColumns}`), 'unexpected_evolution_column'],
    // An index, a table, ALTER COLUMN, DROP or data.
    [
      `${sql0024}\nCREATE INDEX tickets_priority_source_idx ON tickets ("prioritySource");`,
      'unexpected_evolution_index',
    ],
    [`${sql0024}\nCREATE TABLE "ticketPriorities" (id text PRIMARY KEY);`, 'unsupported_evolution_ddl'],
    [`${sql0024}\nALTER TABLE tickets ALTER COLUMN "prioritySource" SET DEFAULT 'tier';`, 'unsupported_evolution_ddl'],
    [`${sql0024}\nALTER TABLE tickets DROP CONSTRAINT tickets_priority_source;`, 'destructive_evolution_ddl'],
    [`${sql0024}\nUPDATE tickets SET "prioritySource" = 'tier';`, 'unsupported_evolution_ddl'],
  ];
  for (const [statement, code] of cases)
    assert.throws(
      () => analyzeEvolutionSql(24, statement),
      error => error.operatorCode === code,
      `${code}: ${statement.slice(-200)}`,
    );
  // Each statement alone is reviewed grammar, but the file must create the whole catalog.
  for (const partial of [
    sql0024.replace(ticketColumns, ticketColumns.replace(', ADD COLUMN "requesterAreaName" text;', ';')),
    sql0024.replace(tier, ''),
    sql0024.replace(priorities, ''),
  ]) {
    assert.equal(analyzeEvolutionSql(24, partial).catalog, TICKET_PRIORITY_SOURCE_CATALOG);
    assert.throws(
      () => analyzeReviewedEvolutionFile(24, partial),
      error => error.operatorCode === 'reviewed_catalog_mismatch',
    );
  }
  // Only 0024 may add these constraints; 0024 is not valid under another index, and there is no index 25 yet.
  for (const index of [9, 18, 22, 23, 25])
    assert.throws(() => analyzeEvolutionSql(index, sql0024), MigrationOperatorError);
  assert.throws(() => analyzeEvolutionSql(24, latest.files[23].content.toString('utf8')), MigrationOperatorError);
});

test('0024 from 0023: audit shows it pending, dry-run leaves nothing, apply adds exactly the reviewed catalog', async () => {
  const client = new FixtureClient({ applied: 24 });
  const audit = await runEvolutionMigrationOperator(client, { through: '0024' });
  assert.deepEqual([audit.migration, audit.pendingMigrations], ['pending', ['0024_ticket_priority_source']]);
  const dry = await runEvolutionMigrationOperator(client, { mode: 'dry-run', through: '0024' });
  assert.equal(dry.migration, 'would_apply');
  assert.deepEqual(client.state, client.initial);
  const report = await runEvolutionMigrationOperator(client, { mode: 'apply', through: '0024' });
  assert.deepEqual(
    [report.migration, report.committed, report.appliedMigrations],
    ['applied', true, ['0024_ticket_priority_source']],
  );
  // No backfill: every existing ticket is 'default' without snapshots, every existing outcome without priorities.
  assert.deepEqual(report.newState, [
    { subject: 'ticketSlaOutcomes.finalPriority', invalid: '0' },
    { subject: 'ticketSlaOutcomes.initialPriority', invalid: '0' },
    { subject: 'tickets.prioritySource', invalid: '0' },
    { subject: 'tickets.requesterAreaId', invalid: '0' },
    { subject: 'tickets.requesterAreaName', invalid: '0' },
    { subject: 'tickets.requesterJobTitle', invalid: '0' },
    { subject: 'tickets.requesterTier', invalid: '0' },
  ]);
  assert.equal(client.state.journal.length, 25);
  assert.equal(client.state.tables.tickets.rows[0].prioritySource, 'default');
  assert.equal(client.state.tables.tickets.rows[0].requesterTier, null);
  assert.equal(client.state.tables.ticketSlaOutcomes.rows[0].initialPriority, null);
  for (const [name, definition] of Object.entries(PRIORITY_DEFINITIONS)) {
    const row = ticketConstraint(client.state, name);
    assert.deepEqual([row.validated, row.definition], [false, definition]);
  }
  // The post-apply audit verifies the catalog again, without DDL or commit.
  client.queries = [];
  assert.equal(
    (await runEvolutionMigrationOperator(client, { through: '0024' })).migration,
    'already_applied_no_changes',
  );
  assert.equal(
    client.queries.some(({ sql }) => /^\s*(CREATE|ALTER|INSERT|UPDATE|DELETE|SAVEPOINT|COMMIT|LOCK)\b/i.test(sql)),
    false,
  );
  // PostgreSQL 18 lists NOT NULL as constraints (contype n): they are columns, already checked as such.
  client.state.constraints.push({
    ...constraintRow(TICKET_PRIORITY_SOURCE_CATALOG.constraints[0]),
    constraint_name: 'tickets_prioritySource_not_null',
    type: 'n',
    definition: 'NOT NULL "prioritySource"',
  });
  assert.equal(
    (await runEvolutionMigrationOperator(client, { through: '0024' })).migration,
    'already_applied_no_changes',
  );
  // 0023 as the target refuses a database that already has 0024.
  await assert.rejects(
    runEvolutionMigrationOperator(client, { through: '0023' }),
    error => error.operatorCode === 'unexpected_database_journal_length',
  );
});

test('0023 and 0024 together (--through=0024): one transaction; a lock timeout in the last statement leaves nothing', async () => {
  const options = { applied: 23, withOutcomes: true, journalAfter: 25 };
  const client = new FixtureClient(options);
  assert.deepEqual((await runEvolutionMigrationOperator(client, { through: '0024' })).pendingMigrations, [
    '0023_member_attributes',
    '0024_ticket_priority_source',
  ]);
  const report = await runEvolutionMigrationOperator(client, { mode: 'apply', through: '0024' });
  assert.deepEqual(report.appliedMigrations, ['0023_member_attributes', '0024_ticket_priority_source']);
  assert.equal(client.commits, 1);
  for (const fail of [
    // The tickets columns and CHECKs already ran: the outcome constraint waits on a reader and times out.
    sql => /ADD CONSTRAINT ticket_sla_outcomes_priorities/.test(sql),
    sql => /ALTER TABLE "ticketSlaOutcomes" ADD COLUMN/.test(sql),
    sql => /ALTER TABLE tickets ADD COLUMN "prioritySource"/.test(sql),
  ]) {
    const failing = new FixtureClient({ ...options, fail });
    await assert.rejects(
      runEvolutionMigrationOperator(failing, { mode: 'apply', through: '0024' }),
      error => evolutionFailureReport(error).code === '55P03',
    );
    assert.equal(failing.commits, 0);
    assert.deepEqual(failing.state, failing.initial);
    assert.equal(failing.state.journal.length, 23);
    assert.equal(ticketColumn(failing.state, 'tickets', 'prioritySource'), undefined);
    assert.equal(failing.state.tables.memberAreas, undefined);
  }
});

test('post-apply audit detects a missing, validated or changed 0024 CHECK, a column with another type or default, a changed hash', async () => {
  const validate = name => state => {
    const row = ticketConstraint(state, name);
    row.validated = true;
    row.definition = row.definition.replace(' NOT VALID', '');
  };
  const drop = name => state => state.constraints.splice(state.constraints.indexOf(ticketConstraint(state, name)), 1);
  const cases = [
    // The constraint is absent after applying.
    [drop('tickets_priority_source'), 'evolution_constraint_missing'],
    [drop('tickets_requester_tier'), 'evolution_constraint_missing'],
    [drop('ticket_sla_outcomes_priorities'), 'evolution_constraint_missing'],
    // VALIDATE CONSTRAINT by hand, or the same CHECK added again without NOT VALID: convalidated becomes true.
    [validate('tickets_priority_source'), 'unexpected_evolution_constraint_validation'],
    [validate('ticket_sla_outcomes_priorities'), 'unexpected_evolution_constraint_validation'],
    [
      state => {
        ticketConstraint(state, 'tickets_requester_tier').definition =
          PRIORITY_DEFINITIONS.tickets_requester_tier.replace(' NOT VALID', '');
      },
      'evolution_constraint_definition_mismatch',
    ],
    // A CHECK with another list, OR instead of AND, deferrable or of another type.
    [
      state => {
        ticketConstraint(state, 'tickets_priority_source').definition =
          `CHECK ("prioritySource" = ANY (ARRAY['default'::text, 'tier'::text, 'manual'::text, 'forced'::text])) NOT VALID`;
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        const row = ticketConstraint(state, 'ticket_sla_outcomes_priorities');
        row.definition = row.definition.replace(' AND ', ' OR ');
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        ticketConstraint(state, 'tickets_requester_tier').deferrable = true;
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        ticketConstraint(state, 'tickets_requester_tier').type = 'f';
      },
      'evolution_constraint_definition_mismatch',
    ],
    // A column with another default, another type or nullability, or missing.
    [
      state => {
        ticketColumn(state, 'tickets', 'prioritySource').column_default = "'tier'::text";
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        ticketColumn(state, 'tickets', 'requesterTier').column_default = "'normal'::text";
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        ticketColumn(state, 'tickets', 'requesterJobTitle').data_type = 'character varying';
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        ticketColumn(state, 'ticketSlaOutcomes', 'finalPriority').data_type = 'integer';
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        ticketColumn(state, 'ticketSlaOutcomes', 'initialPriority').not_null = true;
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        state.tables.tickets.columns = state.tables.tickets.columns.filter(
          row => row.column_name !== 'requesterAreaName',
        );
      },
      'evolution_added_column_schema_mismatch',
    ],
  ];
  for (const [change, code] of cases) {
    const client = await applied0024();
    change(client.state);
    await rejects0024(client, {}, code);
    // The write modes run the same checks before doing anything.
    client.queries = [];
    await rejects0024(client, { mode: 'dry-run' }, code);
    assert.equal(client.commits, 1);
  }
  // A changed file after applying: the audit stops before any query.
  const client = await applied0024(),
    tampered = await loadEvolutionMigrationArtifacts('0024');
  tampered.files[24].content = Buffer.from(sql0024.replace("'manual'", "'forced'"));
  client.queries = [];
  await assert.rejects(
    runEvolutionMigrationOperator(client, { through: '0024', artifacts: tampered }),
    error => error.operatorCode === 'migration_source_hash_mismatch',
  );
  assert.equal(client.queries.length, 0);
});

test('0024 apply: an added FK or index, a VALIDATE, a changed CHECK, column or default, or a backfill aborts before commit', async () => {
  const fk = (table, column) => state => {
    state.constraints.push({
      table_name: table,
      constraint_name: `${table}_extra_fk`,
      type: 'f',
      validated: false,
      deferrable: false,
      deferred: false,
      definition: `FOREIGN KEY ("${column}") REFERENCES "memberAreas"(id) NOT VALID`,
    });
  };
  const cases = [
    [fk('tickets', 'requesterAreaId'), 'unexpected_evolution_constraint'],
    [fk('ticketSlaOutcomes', 'ticketId'), 'unexpected_evolution_constraint'],
    [
      state => {
        state.constraints.push({
          ...ticketConstraint(state, 'tickets_requester_tier'),
          constraint_name: 'tickets_extra',
        });
      },
      'unexpected_evolution_constraint',
    ],
    [
      state => {
        state.indexes.push({
          indexname: 'tickets_priority_source_idx',
          tablename: 'tickets',
          indexdef: 'CREATE INDEX tickets_priority_source_idx ON public.tickets USING btree ("prioritySource")',
        });
      },
      'unexpected_evolution_index',
    ],
    [
      state => {
        state.constraints.splice(state.constraints.indexOf(ticketConstraint(state, 'tickets_requester_tier')), 1);
      },
      'evolution_constraint_missing',
    ],
    [
      state => {
        const row = ticketConstraint(state, 'tickets_priority_source');
        row.validated = true;
        row.definition = row.definition.replace(' NOT VALID', '');
      },
      'unexpected_evolution_constraint_validation',
    ],
    [
      state => {
        ticketConstraint(state, 'ticket_sla_outcomes_priorities').definition =
          `CHECK ("initialPriority" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])) NOT VALID`;
      },
      'evolution_constraint_definition_mismatch',
    ],
    [
      state => {
        ticketColumn(state, 'tickets', 'prioritySource').column_default = "'manual'::text";
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        ticketColumn(state, 'tickets', 'requesterAreaId').data_type = 'integer';
      },
      'evolution_added_column_schema_mismatch',
    ],
    [
      state => {
        state.tables.tickets.rows[0].prioritySource = 'tier';
      },
      'unexpected_evolution_backfill',
    ],
    [
      state => {
        state.tables.ticketSlaOutcomes.rows[0].finalPriority = 'high';
      },
      'unexpected_evolution_backfill',
    ],
  ];
  for (const [afterMigration, code] of cases) {
    const client = new FixtureClient({ applied: 24, afterMigration });
    await rejects0024(client, { mode: 'apply' }, code);
    assert.equal(client.commits, 0);
    assert.deepEqual(client.state, client.initial);
  }
});

test('0024 partial schema: a reviewed CHECK or column that already exists stops before migrating', async () => {
  for (const change of [
    state => {
      state.constraints.push(constraintRow(TICKET_PRIORITY_SOURCE_CATALOG.constraints[0]));
    },
    state => {
      state.constraints.push({ ...constraintRow(TICKET_PRIORITY_SOURCE_CATALOG.constraints[2]), validated: true });
    },
    state => {
      state.tables.tickets.columns.push(column('tickets', 'prioritySource', state.tables.tickets.columns.length + 1));
    },
    state => {
      state.tables.ticketSlaOutcomes.columns.push(
        column('ticketSlaOutcomes', 'finalPriority', state.tables.ticketSlaOutcomes.columns.length + 1, 'text', false),
      );
    },
  ]) {
    for (const mode of ['audit', 'dry-run', 'apply']) {
      const client = new FixtureClient({ applied: 24 });
      change(client.state);
      const before = clone(client.state);
      await rejects0024(client, { mode }, 'partial_evolution_schema_without_journal');
      assert.equal(
        client.queries.some(({ sql }) => /^\s*(CREATE|ALTER|INSERT|SAVEPOINT)\b/i.test(sql)),
        false,
      );
      assert.deepEqual(client.state, before);
    }
  }
});
