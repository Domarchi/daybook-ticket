/** Explicit, reviewed, contiguous evolution release operator. No app imports, seeds, jobs or provider calls. */
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import {
  MigrationOperatorError,
  validateProductionConnectionTargets,
  createMigrationSavepointClient,
} from './migrate-notifications-production.mjs';
import { RELIABILITY_PINNED_MIGRATIONS } from './migrate-reliability-production.mjs';

export { MigrationOperatorError };
/** Extend ONLY after the corresponding PR, normalized journal and isolated SQL rehearsal have been reviewed. */
export const REVIEWED_EVOLUTION_MIGRATIONS = Object.freeze([
  Object.freeze({
    tag: '0007_collaboration',
    when: 1793912000000,
    hash: '19a2066c705193953e3aae2aaf3311bebf732dd7de38f6632a96f79d4da597a5',
  }),
  Object.freeze({
    tag: '0008_organization',
    when: 1793912001000,
    hash: '7f9a8e8d585752e8cecce99414aa10042e517f4e03e84abe579046e90d78f058',
  }),
  Object.freeze({
    tag: '0009_service_context',
    when: 1793912002000,
    hash: 'c0326e1ea6366594eb186020800ae9b413cd309b3dcc789ce6cd466b9b799a25',
  }),
  Object.freeze({
    tag: '0010_automation',
    when: 1793912003000,
    hash: '520cb6ef34cee5ad428c4843388b2b712c3e4825a4591ebbb7fb1dd3e4ad435c',
  }),
  Object.freeze({
    tag: '0011_knowledge',
    when: 1793912004000,
    hash: '62f2fc6b097f0f6512da5921fdf7a89abfd0c93a9aaae9a35a881913099fd38d',
  }),
  Object.freeze({
    tag: '0012_security',
    when: 1793912005000,
    hash: '36887a6204cbd0ca287058be2dc2028d0e881626dea07198b2b2472299e881ed',
  }),
  Object.freeze({
    tag: '0013_workspaces',
    when: 1793912006000,
    hash: '19a3cefe6a40c0d3be54acd7ad3e093b4e49ce46538b2abf0cfe0da69297dd0b',
  }),
  Object.freeze({
    tag: '0014_ticket_queue_indexes',
    when: 1793912007000,
    hash: '363f58fef41d709773a72f646b76514bde9e5bb5df3e55e75e4ed8fa132571af',
  }),
  Object.freeze({
    tag: '0015_ticket_categories',
    when: 1793912008000,
    hash: '3c0e85f75dcc0affe44407f06b92f94512634afe9480808e8e80db486a4e71dc',
  }),
  Object.freeze({
    tag: '0016_equipment_and_requirements',
    when: 1793912009000,
    hash: 'af3ed5d503a0c4f151f5a7739d39dac87e0758b0c88a2eeebfe49b9ed4ea6eb5',
  }),
  Object.freeze({
    tag: '0017_equipment_serial_unique',
    when: 1793912010000,
    hash: '4a35d5a97e1e4459202872afb00c105204a33c078c0dbb3232119d02066fbcee',
  }),
  Object.freeze({
    tag: '0018_security_audit_reset_actions',
    when: 1793912011000,
    hash: '6803d6fe9620df6e771f5434379d3f41484de85c90f737121dfe4d6f420912da',
  }),
  Object.freeze({
    tag: '0019_member_contact_phone',
    when: 1793912012000,
    hash: '99815910b6bb4ea17fd64a9679aad5834903cd5b964e519c25305547c67c5d3c',
  }),
  Object.freeze({
    tag: '0020_form_access_requests',
    when: 1793912013000,
    hash: '51ef54c0912e5944555f5cbb87df23f433d5f200a6c98a7dd154c9f7d3b6bfbb',
  }),
  Object.freeze({
    tag: '0021_workspace_logos',
    when: 1793912014000,
    hash: '847a4f9cfd7e64a04927e1f4552e8e434f7824c4a37c5b9742586e100335a37a',
  }),
  Object.freeze({
    tag: '0022_control_campaigns',
    when: 1793912015000,
    hash: '461bfa89413485f41bd5c7ab7812982433c994007b815b76bf33b88e7a41f4eb',
  }),
  Object.freeze({
    tag: '0023_member_attributes',
    when: 1793912016000,
    hash: 'c632734d597b2c4535e0c787453aa0f16185b11d62231c5154fcbfcb15ef189c',
  }),
  Object.freeze({
    tag: '0024_ticket_priority_source',
    when: 1793912017000,
    hash: '2f03d27c3f26fb0f815fec58e36eced462f3992d95a6265eb7b56eae1e155b4a',
  }),
]);
export const EVOLUTION_PINNED_MIGRATIONS = Object.freeze([
  ...RELIABILITY_PINNED_MIGRATIONS,
  ...REVIEWED_EVOLUTION_MIGRATIONS,
]);
const BASE_TARGET = 'daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const quote = value => `"${value.replaceAll('"', '""')}"`;
function guard(condition, code) {
  if (!condition) throw new MigrationOperatorError(code);
}
export function evolutionConfirmTarget(through) {
  targetIndex(through);
  return `${BASE_TARGET}:through-${through}`;
}
function targetIndex(through) {
  guard(
    typeof through === 'string' && /^(000[7-9]|001[0-9]|002[0-4])$/.test(through),
    'explicit_evolution_prefix_required',
  );
  return Number(through);
}
export function validateEvolutionCliArguments(args, environment) {
  guard(args.length === 2, 'usage_mode_and_through_required');
  const mode = args.find(value => ['--audit', '--dry-run', '--apply'].includes(value)),
    target = args.find(value => /^--through=/.test(value));
  guard(mode && target && new Set(args).size === 2, 'usage_mode_and_through_required');
  const through = target.slice('--through='.length);
  targetIndex(through);
  if (mode !== '--audit')
    guard(
      environment.DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET === evolutionConfirmTarget(through),
      'exact_target_confirmation_required',
    );
  if (mode === '--apply')
    guard(
      environment.DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY === `evolution-through-${through}`,
      'explicit_evolution_apply_guard_required',
    );
  return { mode: mode.slice(2), through };
}
export function validateEvolutionProductionTargets(environment) {
  guard(environment.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'tls_verification_must_remain_enabled');
  const direct = new URL(validateProductionConnectionTargets(environment));
  direct.searchParams.set('sslmode', 'verify-full');
  return direct.toString();
}

/** Small lexical reader, not a general SQL executor. Strings, comments and dollar bodies cannot hide top-level commands. */
function tokens(sql) {
  const result = [];
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) {
      i++;
      continue;
    }
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i + 2);
      i = end < 0 ? sql.length : end + 1;
      continue;
    }
    if (sql.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith('*/', i)) {
          depth--;
          i += 2;
        } else i++;
      }
      guard(depth === 0, 'invalid_evolution_sql');
      continue;
    }
    if (sql[i] === "'" || sql[i] === '"') {
      const delimiter = sql[i],
        kind = delimiter === "'" ? 'string' : 'identifier';
      let value = '';
      i++;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === delimiter) {
          if (sql[i + 1] === delimiter) {
            value += delimiter;
            i += 2;
          } else {
            i++;
            closed = true;
            break;
          }
        } else value += sql[i++];
      }
      guard(closed, 'invalid_evolution_sql');
      result.push({ kind, value });
      continue;
    }
    const dollar = sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0];
    if (dollar) {
      const end = sql.indexOf(dollar, i + dollar.length);
      guard(end >= 0, 'invalid_evolution_sql');
      result.push({ kind: 'body', value: sql.slice(i + dollar.length, end) });
      i = end + dollar.length;
      continue;
    }
    const word = sql.slice(i).match(/^[A-Za-z_][A-Za-z0-9_$]*/)?.[0];
    if (word) {
      result.push({ kind: 'word', value: word.toLowerCase() });
      i += word.length;
      continue;
    }
    const number = sql.slice(i).match(/^\d+/)?.[0];
    if (number) {
      result.push({ kind: 'number', value: number });
      i += number.length;
      continue;
    }
    result.push({ kind: 'symbol', value: sql[i++] });
  }
  return result;
}
const word = (token, value) => token?.kind === 'word' && token.value === value;
const identifier = token => (token && (token.kind === 'identifier' || token.kind === 'word') ? token.value : null);
function groups(input, delimiter = ',') {
  const rows = [];
  let depth = 0,
    row = [];
  for (const token of input) {
    if (token.kind === 'symbol' && token.value === '(') depth++;
    if (token.kind === 'symbol' && token.value === ')') depth--;
    guard(depth >= 0, 'invalid_evolution_sql');
    if (token.kind === 'symbol' && token.value === delimiter && depth === 0) {
      rows.push(row);
      row = [];
    } else row.push(token);
  }
  guard(depth === 0, 'invalid_evolution_sql');
  if (row.length) rows.push(row);
  return rows;
}
function canonical(input) {
  const values = (typeof input === 'string' ? tokens(input) : input)
    .filter(token => token.kind !== 'symbol' || token.value !== ';')
    .map(token =>
      token.kind === 'string'
        ? `'${token.value.replaceAll("'", "''")}'`
        : token.kind === 'body'
          ? '$body$'
          : token.value,
    );
  return values.join(' ').replaceAll('public . ', '').replaceAll('using btree ', '');
}
/** 0018 widens the append-only security audit's closed action list; it never removes an action. */
const AUDIT_ACTIONS_BEFORE = Object.freeze([
  'password_verified',
  'mfa_verified',
  'mfa_enabled',
  'mfa_disabled',
  'recovery_acknowledged',
  'recovery_regenerated',
  'policy_enabled',
  'policy_disabled',
  'session_revoked',
  'other_sessions_revoked',
  'platform_backup_created',
  'business_export_created',
  'member_permissions_changed',
  'configuration_changed',
]);
const AUDIT_ACTIONS_AFTER = Object.freeze([
  ...AUDIT_ACTIONS_BEFORE,
  'password_reset_link_created',
  'password_reset_completed',
]);
const AUDIT_DROP = canonical('ALTER TABLE "securityAudit" DROP CONSTRAINT security_audit_action');
const AUDIT_ADD = canonical(
  `ADD CONSTRAINT security_audit_action CHECK(action IN (${AUDIT_ACTIONS_AFTER.map(value => `'${value}'`).join(',')}))`,
);
const OLD_PUSH = canonical(
  'CREATE UNIQUE INDEX push_subscription_endpoint ON public."pushSubscriptions" USING btree (endpoint)',
);
const NEW_PUSH = canonical(
  'CREATE UNIQUE INDEX push_subscription_endpoint ON public."pushSubscriptions" USING btree ("ownerId","memberId",endpoint)',
);
/**
 * 0023 (F1, member attributes): the exact catalog it adds, as PostgreSQL reports it (pg_get_constraintdef(oid,true) and
 * pg_indexes.indexdef, compared token by token). `statement` is the reviewed SQL the grammar admits; rows without it are
 * created implicitly by CREATE TABLE "memberAreas". The three constraints on members stay NOT VALID: existing rows
 * satisfy them by construction and validating would scan members under lock. Validating them later needs its own
 * reviewed migration and a change here (convalidated becomes true).
 */
export const MEMBER_ATTRIBUTES_CATALOG = Object.freeze({
  /** Created by 0023: its whole set of constraints and indexes is pinned, at apply time and in every later audit. */
  createdTables: Object.freeze(['memberAreas']),
  /** While 0023 applies, no constraint or index outside this catalog may appear on these tables. */
  guardedTables: Object.freeze(['members', 'memberAreas', 'securityAudit']),
  constraints: Object.freeze(
    [
      { table: 'memberAreas', name: 'memberAreas_pkey', type: 'p', validated: true, definition: 'PRIMARY KEY (id)' },
      {
        table: 'memberAreas',
        name: 'memberAreas_ownerId_fkey',
        type: 'f',
        validated: true,
        definition: 'FOREIGN KEY ("ownerId") REFERENCES organizations("ownerId")',
      },
      {
        table: 'memberAreas',
        name: 'member_areas_id_owner',
        type: 'u',
        validated: true,
        definition: 'UNIQUE (id, "ownerId")',
      },
      {
        table: 'memberAreas',
        name: 'member_areas_name_length',
        type: 'c',
        validated: true,
        definition: 'CHECK (char_length(name) >= 1 AND char_length(name) <= 80)',
      },
      {
        table: 'memberAreas',
        name: 'member_areas_version',
        type: 'c',
        validated: true,
        definition: 'CHECK (version >= 0)',
      },
      {
        table: 'members',
        name: 'members_user_tier',
        type: 'c',
        validated: false,
        statement: `ADD CONSTRAINT members_user_tier CHECK ("userTier" IN ('low','normal','high')) NOT VALID`,
        definition: `CHECK ("userTier" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])) NOT VALID`,
      },
      {
        table: 'members',
        name: 'members_job_title_length',
        type: 'c',
        validated: false,
        statement: 'ADD CONSTRAINT members_job_title_length CHECK (char_length("jobTitle") <= 160) NOT VALID',
        definition: 'CHECK (char_length("jobTitle") <= 160) NOT VALID',
      },
      {
        table: 'members',
        name: 'members_area_owner',
        type: 'f',
        validated: false,
        statement:
          'ADD CONSTRAINT members_area_owner FOREIGN KEY ("areaId", "ownerId") REFERENCES "memberAreas" (id, "ownerId") NOT VALID',
        definition: 'FOREIGN KEY ("areaId", "ownerId") REFERENCES "memberAreas"(id, "ownerId") NOT VALID',
      },
    ].map(item => Object.freeze(item)),
  ),
  indexes: Object.freeze(
    [
      {
        table: 'memberAreas',
        name: 'memberAreas_pkey',
        definition: 'CREATE UNIQUE INDEX "memberAreas_pkey" ON public."memberAreas" USING btree (id)',
      },
      {
        table: 'memberAreas',
        name: 'member_areas_id_owner',
        definition: 'CREATE UNIQUE INDEX member_areas_id_owner ON public."memberAreas" USING btree (id, "ownerId")',
      },
      {
        table: 'memberAreas',
        name: 'member_areas_active_name',
        statement:
          'CREATE UNIQUE INDEX member_areas_active_name ON "memberAreas" ("ownerId", lower(name)) WHERE NOT archived',
        definition:
          'CREATE UNIQUE INDEX member_areas_active_name ON public."memberAreas" USING btree ("ownerId", lower(name)) WHERE (NOT archived)',
      },
      {
        table: 'memberAreas',
        name: 'member_areas_owner',
        statement: 'CREATE INDEX member_areas_owner ON "memberAreas" ("ownerId", archived, name, id)',
        definition:
          'CREATE INDEX member_areas_owner ON public."memberAreas" USING btree ("ownerId", archived, name, id)',
      },
    ].map(item => Object.freeze(item)),
  ),
});
/**
 * 0024 (F2, priority source and requester snapshot): only ALTER TABLE on tickets and ticketSlaOutcomes, and only these
 * seven `ADD COLUMN` and three `ADD CONSTRAINT … CHECK … NOT VALID`, each with its reviewed text (`statement`, compared
 * token by token: another type, default, nullability, inline REFERENCES or CHECK list is another statement). No table,
 * index or foreign key. `definition` is pg_get_constraintdef(oid,true) on PostgreSQL 17 and the columns are what
 * format_type and pg_get_expr report; both are verified right after migrating and in every later audit. The CHECKs
 * stay NOT VALID (every existing row holds by construction: 'default' and NULL); validating them later needs its own
 * reviewed migration and a change here.
 */
const PRIORITIES = "ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]";
export const TICKET_PRIORITY_SOURCE_CATALOG = Object.freeze({
  createdTables: Object.freeze([]),
  /** While 0024 applies, no constraint or index outside this catalog may appear on these tables. */
  guardedTables: Object.freeze(['tickets', 'ticketSlaOutcomes']),
  columns: Object.freeze(
    [
      {
        table: 'tickets',
        column_name: 'prioritySource',
        statement: `ADD COLUMN "prioritySource" text NOT NULL DEFAULT 'default'`,
        data_type: 'text',
        not_null: true,
        column_default: "'default'::text",
      },
      ...['requesterTier', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'].map(name => ({
        table: 'tickets',
        column_name: name,
        statement: `ADD COLUMN "${name}" text`,
        data_type: 'text',
        not_null: false,
        column_default: null,
      })),
      ...['initialPriority', 'finalPriority'].map(name => ({
        table: 'ticketSlaOutcomes',
        column_name: name,
        statement: `ADD COLUMN "${name}" text`,
        data_type: 'text',
        not_null: false,
        column_default: null,
      })),
    ].map(item => Object.freeze(item)),
  ),
  constraints: Object.freeze(
    [
      {
        table: 'tickets',
        name: 'tickets_priority_source',
        type: 'c',
        validated: false,
        statement: `ADD CONSTRAINT tickets_priority_source CHECK ("prioritySource" IN ('default','tier','manual')) NOT VALID`,
        definition: `CHECK ("prioritySource" = ANY (ARRAY['default'::text, 'tier'::text, 'manual'::text])) NOT VALID`,
      },
      {
        table: 'tickets',
        name: 'tickets_requester_tier',
        type: 'c',
        validated: false,
        statement: `ADD CONSTRAINT tickets_requester_tier CHECK ("requesterTier" IN ('low','normal','high')) NOT VALID`,
        definition: `CHECK ("requesterTier" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])) NOT VALID`,
      },
      {
        table: 'ticketSlaOutcomes',
        name: 'ticket_sla_outcomes_priorities',
        type: 'c',
        validated: false,
        statement: `ADD CONSTRAINT ticket_sla_outcomes_priorities CHECK ("initialPriority" IN ('low','normal','high','urgent') AND "finalPriority" IN ('low','normal','high','urgent')) NOT VALID`,
        definition: `CHECK (("initialPriority" = ANY (${PRIORITIES})) AND ("finalPriority" = ANY (${PRIORITIES}))) NOT VALID`,
      },
    ].map(item => Object.freeze(item)),
  ),
  indexes: Object.freeze([]),
});
function columnDefinition(input) {
  const name = identifier(input[0]),
    kind = input[1]?.value;
  guard(name && ['text', 'integer', 'boolean', 'bigint', 'timestamptz'].includes(kind), 'unsupported_evolution_column');
  let value = null,
    expression = null;
  const index = input.findIndex(token => word(token, 'default'));
  if (index >= 0) {
    const token = input[index + 1];
    guard(token, 'unsupported_evolution_default');
    if (token.kind === 'string') {
      guard(kind === 'text', 'unsupported_evolution_default');
      value = token.value;
      expression = `'${value.replaceAll("'", "''")}'::text`;
    } else if (token.kind === 'number') {
      guard(
        ['integer', 'bigint'].includes(kind) && Number.isSafeInteger(Number(token.value)),
        'unsupported_evolution_default',
      );
      value = Number(token.value);
      expression = String(value);
    } else if (word(token, 'true') || word(token, 'false')) {
      guard(kind === 'boolean', 'unsupported_evolution_default');
      value = token.value === 'true';
      expression = token.value;
    } else throw new MigrationOperatorError('unsupported_evolution_default');
    const following = input[index + 2];
    guard(
      !following ||
        ['not', 'primary', 'references', 'check', 'constraint', 'unique'].some(item => word(following, item)),
      'unsupported_evolution_default',
    );
  }
  const notNull = input.some(
    (token, index) =>
      (word(token, 'not') && word(input[index + 1], 'null')) ||
      (word(token, 'primary') && word(input[index + 1], 'key')),
  );
  return {
    column_name: name,
    data_type: kind === 'timestamptz' ? 'timestamp with time zone' : kind,
    not_null: notNull,
    column_default: expression,
    defaultValue: value,
  };
}
const SAFE_DEFAULTS = {
  evolutionFeatures: { featuresJson: '{}' },
  serviceContextNotificationSettings: { enabled: false },
  automationSettings: { enabled: false },
  automationRules: { enabled: false },
  securityPolicies: { requireStaffMfa: false },
  authUser: { twoFactorEnabled: false },
  workspaceProfiles: { state: 'draft', mailEnabled: false, inboundEnabled: false },
  /** 0023: every existing person keeps the normal category. */
  members: { userTier: 'normal' },
  /** 0024: every existing ticket keeps the plain default priority source (no derivation, no manual mark). */
  tickets: { prioritySource: 'default' },
};
function safeDefaults(table, columns) {
  for (const [name, value] of Object.entries(SAFE_DEFAULTS[table] || {})) {
    const column = columns.find(item => item.column_name === name);
    if (column)
      guard(column.defaultValue === value && column.column_default !== null, 'unsafe_evolution_activation_default');
  }
}

/**
 * 0024: one part of `ALTER TABLE tickets|"ticketSlaOutcomes"`. Only a reviewed column (exact text, once) or a reviewed
 * CHECK NOT VALID (exact text, on its table, once). Anything else (VALIDATE, ALTER COLUMN, another table) is refused.
 */
function reviewedTicketAlteration(catalog, table, part, plan) {
  if (word(part[0], 'add') && word(part[1], 'column')) {
    const reviewed = catalog.columns.find(
      item => item.table === table && canonical(item.statement) === canonical(part),
    );
    guard(
      reviewed && !plan.additions.some(item => item.table === table && item.column_name === reviewed.column_name),
      'unexpected_evolution_column',
    );
    const definition = columnDefinition(part.slice(2));
    guard(
      ['column_name', 'data_type', 'not_null', 'column_default'].every(key => definition[key] === reviewed[key]),
      'unexpected_evolution_column',
    );
    guard(!definition.not_null || definition.column_default !== null, 'unsafe_nonnullable_evolution_addition');
    safeDefaults(table, [definition]);
    plan.additions.push({ table, ...definition });
    return;
  }
  guard(word(part[0], 'add') && word(part[1], 'constraint'), 'unsupported_evolution_ddl');
  const reviewed = catalog.constraints.find(
    item => item.table === table && item.statement && canonical(item.statement) === canonical(part),
  );
  guard(
    reviewed && !plan.constraints.some(item => item.table === table && item.name === reviewed.name),
    'unexpected_ticket_constraint',
  );
  plan.constraints.push({ table, name: reviewed.name });
}

/** Reviewed hash validation is also mandatory. This additional grammar rejects data writes and destructive DDL. */
export function analyzeEvolutionSql(index, sql) {
  guard(
    Number.isInteger(index) && index >= 7 && index <= 24 && typeof sql === 'string' && !sql.includes('\0'),
    'invalid_evolution_sql',
  );
  const catalog = index === 23 ? MEMBER_ATTRIBUTES_CATALOG : index === 24 ? TICKET_PRIORITY_SOURCE_CATALOG : null;
  const plan = {
    tables: [],
    additions: [],
    indexes: [],
    /** Constraints added with ALTER TABLE … ADD CONSTRAINT outside the reviewed replacements (0023 and 0024). */
    constraints: [],
    /** The exact catalog the migration must leave (0023 and 0024). */
    catalog,
    replacesPushEndpoint: false,
    replacesAttachmentKind: false,
    replacesAuditAction: false,
  };
  let droppedPush = 0,
    createdPush = 0,
    droppedKind = 0,
    createdKind = 0,
    droppedAudit = 0,
    createdAudit = 0;
  for (const statement of groups(tokens(sql), ';')) {
    if (word(statement[0], 'create') && word(statement[1], 'table')) {
      const name = identifier(statement[2]);
      guard(name && statement[3]?.value === '(' && statement.at(-1)?.value === ')', 'unsupported_evolution_ddl');
      guard(!catalog || catalog.createdTables.includes(name), 'unsupported_evolution_ddl');
      const definitions = groups(statement.slice(4, -1)),
        columns = definitions
          .filter(row => !['constraint', 'primary', 'foreign', 'unique', 'check'].some(value => word(row[0], value)))
          .map(columnDefinition);
      guard(
        columns.length > 0 && new Set(columns.map(item => item.column_name)).size === columns.length,
        'invalid_evolution_table',
      );
      for (const row of definitions.filter(row => word(row[0], 'primary') && word(row[1], 'key')))
        for (const token of row.slice(3, -1)) {
          const name = identifier(token),
            column = columns.find(item => item.column_name === name);
          if (column) column.not_null = true;
        }
      safeDefaults(name, columns);
      plan.tables.push({ name, columns });
      continue;
    }
    if (word(statement[0], 'alter') && word(statement[1], 'table')) {
      const table = identifier(statement[2]);
      guard(table, 'unsupported_evolution_ddl');
      if (word(statement[3], 'drop')) {
        if (index === 18 && canonical(statement) === AUDIT_DROP) {
          droppedAudit++;
          continue;
        }
        guard(
          index === 9 && canonical(statement) === canonical('ALTER TABLE attachments DROP CONSTRAINT attachments_kind'),
          'destructive_evolution_ddl',
        );
        droppedKind++;
        continue;
      }
      const parts = groups(statement.slice(3));
      for (const part of parts) {
        if (catalog?.columns) reviewedTicketAlteration(catalog, table, part, plan);
        else if (word(part[0], 'add') && word(part[1], 'column')) {
          const definition = columnDefinition(part.slice(2));
          guard(!definition.not_null || definition.column_default !== null, 'unsafe_nonnullable_evolution_addition');
          safeDefaults(table, [definition]);
          plan.additions.push({ table, ...definition });
        } else if (index === 18 && table === 'securityAudit') {
          guard(canonical(part) === AUDIT_ADD, 'unexpected_audit_constraint_replacement');
          createdAudit++;
        } else if (catalog && table === 'members' && word(part[0], 'add') && word(part[1], 'constraint')) {
          // 0023: exactly one of the three reviewed NOT VALID constraints, once each. Nothing else on members.
          const reviewed = catalog.constraints.find(
            item => item.table === table && item.statement && canonical(item.statement) === canonical(part),
          );
          guard(
            reviewed && !plan.constraints.some(item => item.name === reviewed.name),
            'unexpected_member_constraint',
          );
          plan.constraints.push({ table, name: reviewed.name });
        } else {
          guard(
            index === 9 &&
              table === 'attachments' &&
              word(part[0], 'add') &&
              word(part[1], 'constraint') &&
              ['attachments_kind', 'attachment_contract_scope'].includes(identifier(part[2])) &&
              word(part[3], 'check'),
            'unsupported_evolution_ddl',
          );
          if (identifier(part[2]) === 'attachments_kind') {
            guard(
              canonical(part) ===
                canonical("ADD CONSTRAINT attachments_kind CHECK(kind IN ('request','reply','note','contract'))"),
              'unexpected_attachment_constraint_replacement',
            );
            createdKind++;
          }
        }
      }
      continue;
    }
    if (word(statement[0], 'drop')) {
      guard(
        index === 13 && canonical(statement) === canonical('DROP INDEX push_subscription_endpoint'),
        'destructive_evolution_ddl',
      );
      droppedPush++;
      continue;
    }
    if (
      word(statement[0], 'create') &&
      (word(statement[1], 'index') || (word(statement[1], 'unique') && word(statement[2], 'index')))
    ) {
      const position = word(statement[1], 'unique') ? 3 : 2,
        name = identifier(statement[position]);
      guard(
        name && word(statement[position + 1], 'on') && identifier(statement[position + 2]),
        'unsupported_evolution_ddl',
      );
      if (name === 'push_subscription_endpoint') {
        guard(index === 13 && canonical(statement) === NEW_PUSH, 'unexpected_push_index_replacement');
        createdPush++;
      }
      if (catalog) {
        const reviewed = catalog.indexes.find(item => item.name === name && item.statement);
        guard(
          reviewed &&
            canonical(statement) === canonical(reviewed.statement) &&
            !plan.indexes.some(item => item.name === name),
          'unexpected_evolution_index',
        );
      }
      plan.indexes.push({ name, table: identifier(statement[position + 2]) });
      continue;
    }
    if (word(statement[0], 'create') && word(statement[1], 'function')) {
      const name = identifier(statement[2]),
        approved =
          (index === 12 && name === 'daybook_security_audit_immutable') ||
          (index === 13 && name === 'daybook_workspace_quota');
      guard(
        approved && canonical(statement) === `create function ${name} ( ) returns trigger language plpgsql as $body$`,
        'unsupported_evolution_function',
      );
      continue;
    }
    if (word(statement[0], 'create') && word(statement[1], 'trigger')) {
      const name = identifier(statement[2]),
        allowed =
          (index === 12 && name === 'security_audit_immutable') ||
          (index === 13 &&
            [
              'workspace_quota_members',
              'workspace_quota_tickets',
              'workspace_quota_messages',
              'workspace_quota_attachments',
              'workspace_quota_mail',
            ].includes(name));
      guard(allowed && !statement.some(token => token.kind === 'body'), 'unsupported_evolution_trigger');
      continue;
    }
    throw new MigrationOperatorError('unsupported_evolution_ddl');
  }
  guard(droppedPush === createdPush && droppedPush <= 1, 'unexpected_push_index_replacement');
  guard(droppedKind === createdKind && droppedKind <= 1, 'unexpected_attachment_constraint_replacement');
  guard(droppedAudit === createdAudit && droppedAudit <= 1, 'unexpected_audit_constraint_replacement');
  plan.replacesAttachmentKind = droppedKind === 1;
  plan.replacesAuditAction = droppedAudit === 1;
  plan.replacesPushEndpoint = droppedPush === 1;
  return plan;
}
/** The whole reviewed file creates every reviewed table, index and constraint of its catalog (and nothing else). */
function completeReviewedCatalog(plan) {
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  guard(
    same(
      plan.tables.map(table => table.name),
      plan.catalog.createdTables,
    ) &&
      same(
        plan.indexes.map(index => index.name),
        plan.catalog.indexes.filter(item => item.statement).map(item => item.name),
      ) &&
      same(
        plan.constraints.map(item => item.name),
        plan.catalog.constraints.filter(item => item.statement).map(item => item.name),
      ) &&
      (!plan.catalog.columns ||
        same(
          plan.additions.map(item => `${item.table}.${item.column_name}`),
          plan.catalog.columns.map(item => `${item.table}.${item.column_name}`),
        )),
    'reviewed_catalog_mismatch',
  );
}
/** The grammar of one whole reviewed file: each statement admitted and, for 0023 and 0024, the complete catalog. */
export function analyzeReviewedEvolutionFile(index, sql) {
  const plan = analyzeEvolutionSql(index, sql);
  if (plan.catalog) completeReviewedCatalog(plan);
  return plan;
}
function checkedArtifacts(source, through) {
  const index = targetIndex(through);
  guard(index < EVOLUTION_PINNED_MIGRATIONS.length, 'evolution_prefix_not_reviewed');
  let journal;
  try {
    journal = JSON.parse(source.journalText);
  } catch {
    throw new MigrationOperatorError('invalid_source_journal');
  }
  guard(
    journal.version === '7' &&
      journal.dialect === 'postgresql' &&
      Array.isArray(journal.entries) &&
      journal.entries.length > index &&
      journal.entries.length <= 256 &&
      Array.isArray(source.files) &&
      source.files.length === index + 1,
    'unexpected_source_journal',
  );
  for (const [i, entry] of journal.entries.entries())
    guard(
      entry?.idx === i &&
        entry.version === '7' &&
        entry.breakpoints === true &&
        Number.isSafeInteger(entry.when) &&
        entry.when > 0 &&
        (i === 0 || entry.when > journal.entries[i - 1].when) &&
        typeof entry.tag === 'string' &&
        new RegExp(`^${String(i).padStart(4, '0')}_[a-z0-9_]+$`).test(entry.tag),
      'noncontiguous_source_journal',
    );
  const files = EVOLUTION_PINNED_MIGRATIONS.slice(0, index + 1).map((pinned, i) => {
    const entry = journal.entries[i],
      file = source.files[i];
    guard(
      entry.tag === pinned.tag &&
        entry.when === pinned.when &&
        (i < 7 || pinned.when === 1793912000000 + 1000 * (i - 7)),
      'unexpected_source_journal',
    );
    guard(
      file?.tag === pinned.tag &&
        file.when === pinned.when &&
        file.hash === pinned.hash &&
        (Buffer.isBuffer(file.content) || typeof file.content === 'string'),
      'migration_source_hash_mismatch',
    );
    const content = Buffer.from(file.content);
    guard(sha256(content) === pinned.hash, 'migration_source_hash_mismatch');
    const plan = i < 7 ? undefined : analyzeReviewedEvolutionFile(i, content.toString('utf8'));
    return { ...pinned, content, ...(plan ? { plan } : {}) };
  });
  return {
    files,
    journalText: JSON.stringify({ version: '7', dialect: 'postgresql', entries: journal.entries.slice(0, index + 1) }),
  };
}
export async function loadEvolutionMigrationArtifacts(
  through,
  folder = new URL('../drizzle-postgres/', import.meta.url),
) {
  const index = targetIndex(through);
  guard(index < EVOLUTION_PINNED_MIGRATIONS.length, 'evolution_prefix_not_reviewed');
  const directory = folder instanceof URL ? fileURLToPath(folder) : folder;
  const journalText = await readFile(join(directory, 'meta/_journal.json'), 'utf8'),
    files = await Promise.all(
      EVOLUTION_PINNED_MIGRATIONS.slice(0, index + 1).map(async pinned => ({
        ...pinned,
        content: await readFile(join(directory, `${pinned.tag}.sql`)),
      })),
    );
  return checkedArtifacts({ journalText, files }, through);
}
export function validateEvolutionMigrationJournal(rows, through) {
  const last = targetIndex(through);
  guard(last < EVOLUTION_PINNED_MIGRATIONS.length, 'evolution_prefix_not_reviewed');
  guard(Array.isArray(rows) && rows.length >= 7 && rows.length <= last + 1, 'unexpected_database_journal_length');
  rows.forEach((row, i) =>
    guard(
      row.hash === EVOLUTION_PINNED_MIGRATIONS[i].hash &&
        String(row.created_at) === String(EVOLUTION_PINNED_MIGRATIONS[i].when),
      'unexpected_database_journal',
    ),
  );
  return rows.length;
}
async function journal(client) {
  return (await client.query('SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id')).rows;
}
async function columns(client) {
  const rows = (
    await client.query(`SELECT c.relname AS table_name,a.attname AS column_name,a.attnum::integer AS position,format_type(a.atttypid,a.atttypmod) AS data_type,a.attnotnull AS not_null,pg_get_expr(d.adbin,d.adrelid) AS column_default,a.attidentity AS identity,a.attgenerated AS generated,a.attcollation::text AS collation
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname COLLATE "C",a.attnum`)
  ).rows;
  const tables = new Map();
  for (const row of rows) tables.set(row.table_name, [...(tables.get(row.table_name) || []), row]);
  guard(
    ['tickets', 'messages', 'mailOutbox', 'members', 'authUser', 'organizations', 'pushSubscriptions'].every(table =>
      tables.has(table),
    ),
    'unexpected_public_schema',
  );
  return tables;
}
async function indexes(client) {
  return (
    await client.query(
      'SELECT indexname,tablename,indexdef FROM pg_indexes WHERE schemaname=\'public\' ORDER BY indexname COLLATE "C"',
    )
  ).rows;
}
async function constraints(client) {
  return (
    await client.query(
      `SELECT r.relname AS table_name,c.conname AS constraint_name,c.contype AS type,c.convalidated AS validated,c.condeferrable AS deferrable,c.condeferred AS deferred,pg_get_constraintdef(c.oid,true) AS definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' ORDER BY r.relname COLLATE "C",c.conname COLLATE "C"`,
    )
  ).rows;
}
function listConstraint(definition, column, values) {
  const input = tokens(definition).filter(token => token.kind !== 'symbol' || !['(', ')', ';'].includes(token.value)),
    withoutCasts = [];
  for (let i = 0; i < input.length; i++) {
    if (input[i]?.value === ':' && input[i + 1]?.value === ':' && word(input[i + 2], 'text')) {
      i += 2;
      continue;
    }
    withoutCasts.push(input[i]);
  }
  const actual = canonical(withoutCasts),
    expected = canonical(`CHECK(${column}=ANY(ARRAY[${values.map(value => "'" + value + "'").join(',')}]))`);
  return (
    actual ===
      canonical(tokens(expected).filter(token => token.kind !== 'symbol' || !['(', ')'].includes(token.value))) ||
    actual ===
      canonical(
        tokens(`CHECK(${column} IN (${values.map(value => "'" + value + "'").join(',')}))`).filter(
          token => token.kind !== 'symbol' || !['(', ')'].includes(token.value),
        ),
      )
  );
}
function validKindConstraint(row, values) {
  return (
    row?.table_name === 'attachments' &&
    row.constraint_name === 'attachments_kind' &&
    row.type === 'c' &&
    row.validated === true &&
    row.deferrable === false &&
    row.deferred === false &&
    listConstraint(row.definition, 'kind', values)
  );
}
function validAuditConstraint(row, values) {
  return (
    row?.table_name === 'securityAudit' &&
    row.constraint_name === 'security_audit_action' &&
    row.type === 'c' &&
    row.validated === true &&
    row.deferrable === false &&
    row.deferred === false &&
    listConstraint(row.definition, 'action', values)
  );
}
function verifyConstraints(before, after, pending) {
  const replacement = pending.some(file => file.plan.replacesAttachmentKind),
    auditReplacement = pending.some(file => file.plan.replacesAuditAction),
    byName = new Map(after.map(row => [`${row.table_name}:${row.constraint_name}`, row]));
  for (const row of before) {
    const current = byName.get(`${row.table_name}:${row.constraint_name}`);
    if (replacement && row.table_name === 'attachments' && row.constraint_name === 'attachments_kind')
      guard(
        validKindConstraint(row, ['request', 'reply', 'note']) &&
          validKindConstraint(current, ['request', 'reply', 'note', 'contract']),
        'unexpected_attachment_constraint_replacement',
      );
    else if (auditReplacement && row.table_name === 'securityAudit' && row.constraint_name === 'security_audit_action')
      guard(
        validAuditConstraint(row, AUDIT_ACTIONS_BEFORE) && validAuditConstraint(current, AUDIT_ACTIONS_AFTER),
        'unexpected_audit_constraint_replacement',
      );
    else guard(current && JSON.stringify(current) === JSON.stringify(row), 'existing_constraint_definition_changed');
  }
  if (auditReplacement)
    guard(
      before.some(row => row.table_name === 'securityAudit' && row.constraint_name === 'security_audit_action'),
      'missing_original_audit_constraint',
    );
  if (replacement)
    guard(
      before.some(row => row.table_name === 'attachments' && row.constraint_name === 'attachments_kind'),
      'missing_original_attachment_constraint',
    );
}
const constraintKey = row => `${row.table_name}:${row.constraint_name}`;
const reviewedCatalogs = files => files.map(file => file.plan.catalog).filter(Boolean);
/**
 * 0023 and 0024 applied (right after migrating, and in every later audit or write mode): each reviewed constraint and index
 * exists with its exact definition, NOT VALID ones are still not validated, and a table the migration created has
 * exactly its reviewed constraints and indexes. PostgreSQL 18 also lists NOT NULL as constraints (contype n): those are
 * columns, already checked as such.
 */
function verifyReviewedCatalog(constraintRows, indexRows, files) {
  for (const catalog of reviewedCatalogs(files)) {
    const constraints = new Map(constraintRows.map(row => [constraintKey(row), row])),
      indexes = new Map(indexRows.map(row => [row.indexname, row]));
    for (const expected of catalog.constraints) {
      const row = constraints.get(`${expected.table}:${expected.name}`);
      guard(row, 'evolution_constraint_missing');
      guard(row.validated === expected.validated, 'unexpected_evolution_constraint_validation');
      guard(
        row.type === expected.type &&
          row.deferrable === false &&
          row.deferred === false &&
          typeof row.definition === 'string' &&
          canonical(row.definition) === canonical(expected.definition),
        'evolution_constraint_definition_mismatch',
      );
    }
    for (const expected of catalog.indexes) {
      const row = indexes.get(expected.name);
      guard(row?.tablename === expected.table, 'evolution_index_missing');
      guard(
        typeof row.indexdef === 'string' && canonical(row.indexdef) === canonical(expected.definition),
        'evolution_index_definition_mismatch',
      );
    }
    for (const table of catalog.createdTables) {
      guard(
        constraintRows.filter(row => row.table_name === table && row.type !== 'n').length ===
          catalog.constraints.filter(item => item.table === table).length,
        'unexpected_evolution_constraint',
      );
      guard(
        indexRows.filter(row => row.tablename === table).length ===
          catalog.indexes.filter(item => item.table === table).length,
        'unexpected_evolution_index',
      );
    }
  }
}
/**
 * 0024 applied (right after migrating, and in every later audit or write mode): each reviewed column exists with the
 * literal type, nullability and default of the catalog, not only what the pinned file parses to.
 */
function verifyReviewedColumns(tables, files) {
  for (const catalog of reviewedCatalogs(files))
    for (const expected of catalog.columns ?? [])
      guard(
        checkColumn(
          tables.get(expected.table)?.find(item => item.column_name === expected.column_name),
          expected,
        ),
        'evolution_added_column_schema_mismatch',
      );
}
/** 0023 and 0024 pending: none of their reviewed names exists yet (a hand-made object would make the journal lie). */
function verifyPendingCatalog(constraintRows, indexRows, pending) {
  for (const catalog of reviewedCatalogs(pending))
    guard(
      !catalog.constraints.some(item =>
        constraintRows.some(row => row.table_name === item.table && row.constraint_name === item.name),
      ) && !catalog.indexes.some(item => indexRows.some(row => row.indexname === item.name)),
      'partial_evolution_schema_without_journal',
    );
}
/** 0023 or 0024 just applied: on its guarded tables, every new constraint or index is one of the reviewed catalog. */
function verifyOnlyReviewedObjects(before, after, beforeIndexes, afterIndexes, pending) {
  for (const catalog of reviewedCatalogs(pending)) {
    const existing = new Set(before.map(constraintKey)),
      reviewed = new Set(catalog.constraints.map(item => `${item.table}:${item.name}`)),
      existingIndexes = new Set(beforeIndexes.map(row => row.indexname)),
      reviewedIndexes = new Set(catalog.indexes.map(item => item.name));
    guard(
      after.every(
        row =>
          !catalog.guardedTables.includes(row.table_name) ||
          row.type === 'n' ||
          existing.has(constraintKey(row)) ||
          reviewed.has(constraintKey(row)),
      ),
      'unexpected_evolution_constraint',
    );
    guard(
      afterIndexes.every(
        row =>
          !catalog.guardedTables.includes(row.tablename) ||
          existingIndexes.has(row.indexname) ||
          reviewedIndexes.has(row.indexname),
      ),
      'unexpected_evolution_index',
    );
  }
}
async function fingerprints(client, tables) {
  const labels = [...tables.keys()],
    sql = [...tables].map(
      ([table, columns], i) =>
        `SELECT $${i + 1}::text AS "table",${columns.length}::integer AS columns,count(*)::text AS rows,encode(sha256(convert_to(COALESCE(string_agg(row_hash,'' ORDER BY row_hash COLLATE "C"),''),'UTF8')),'hex') AS sha256 FROM (SELECT encode(sha256(convert_to(jsonb_build_array(${columns.map(column => quote(column.column_name)).join(',')})::text,'UTF8')),'hex') AS row_hash FROM public.${quote(table)}) original_rows`,
    );
  return (
    await client.query(
      `SELECT * FROM (${sql.join(' UNION ALL ')}) all_fingerprints ORDER BY "table" COLLATE "C"`,
      labels,
    )
  ).rows;
}
function checkColumn(actual, expected) {
  return (
    actual && ['column_name', 'data_type', 'not_null', 'column_default'].every(key => actual[key] === expected[key])
  );
}
function verifySchema(tables, source, count) {
  const applied = source.files.slice(7, count),
    pending = source.files.slice(Math.max(7, count));
  for (const file of applied) {
    for (const table of file.plan.tables) {
      const expected = [
          ...table.columns,
          ...applied.flatMap(item => item.plan.additions.filter(column => column.table === table.name)),
        ],
        actual = tables.get(table.name);
      guard(
        actual?.length === expected.length && expected.every((column, i) => checkColumn(actual[i], column)),
        'evolution_table_schema_mismatch',
      );
    }
    for (const column of file.plan.additions)
      guard(
        checkColumn(
          tables.get(column.table)?.find(item => item.column_name === column.column_name),
          column,
        ),
        'evolution_added_column_schema_mismatch',
      );
  }
  for (const file of pending) {
    for (const table of file.plan.tables) guard(!tables.has(table.name), 'partial_evolution_schema_without_journal');
    for (const column of file.plan.additions)
      guard(
        !tables.get(column.table)?.some(item => item.column_name === column.column_name),
        'partial_evolution_schema_without_journal',
      );
  }
}
function verifyOriginals(before, after, pending) {
  const created = pending.flatMap(file => file.plan.tables.map(table => table.name)),
    expected = [...new Set([...before.keys(), ...created])].sort();
  guard(JSON.stringify([...after.keys()].sort()) === JSON.stringify(expected), 'unexpected_public_schema_change');
  for (const [table, old] of before) {
    const current = after.get(table);
    guard(
      current && old.every((column, i) => JSON.stringify(column) === JSON.stringify(current[i])),
      'existing_column_definition_changed',
    );
    const added = pending.flatMap(file =>
      file.plan.additions.filter(column => column.table === table).map(column => column.column_name),
    );
    guard(
      JSON.stringify(current.map(column => column.column_name)) ===
        JSON.stringify([...old.map(column => column.column_name), ...added]),
      'unexpected_public_column_change',
    );
  }
}
function verifyAppliedIndexes(current, source, count) {
  const byName = new Map(current.map(row => [row.indexname, row]));
  for (const file of source.files.slice(7, count))
    for (const index of file.plan.indexes)
      guard(byName.get(index.name)?.tablename === index.table, 'evolution_index_missing');
  if (source.files.slice(7, count).some(file => file.plan.replacesPushEndpoint))
    guard(
      canonical(byName.get('push_subscription_endpoint')?.indexdef || '') === NEW_PUSH,
      'unexpected_push_index_replacement',
    );
}
function verifyIndexes(before, after, pending) {
  const replacement = pending.some(file => file.plan.replacesPushEndpoint),
    byName = new Map(after.map(row => [row.indexname, row]));
  for (const row of before) {
    const current = byName.get(row.indexname);
    if (replacement && row.indexname === 'push_subscription_endpoint') {
      guard(
        row.tablename === 'pushSubscriptions' &&
          canonical(row.indexdef) === OLD_PUSH &&
          current?.tablename === 'pushSubscriptions' &&
          canonical(current.indexdef) === NEW_PUSH,
        'unexpected_push_index_replacement',
      );
    } else guard(current && JSON.stringify(current) === JSON.stringify(row), 'existing_index_definition_changed');
  }
  if (replacement)
    guard(
      before.some(row => row.indexname === 'push_subscription_endpoint'),
      'missing_original_push_index',
    );
  for (const file of pending)
    for (const index of file.plan.indexes)
      guard(byName.get(index.name)?.tablename === index.table, 'evolution_index_missing');
}
async function newStateCounts(client, pending) {
  const created = pending.flatMap(file => file.plan.tables.map(table => table.name)),
    additions = pending.flatMap(file => file.plan.additions),
    parts = [],
    values = [];
  for (const table of created) {
    values.push(table);
    parts.push(`SELECT $${values.length}::text AS subject,count(*)::text AS invalid FROM public.${quote(table)}`);
  }
  for (const column of additions) {
    values.push(`${column.table}.${column.column_name}`, column.defaultValue);
    parts.push(
      `SELECT $${values.length - 1}::text AS subject,count(*)::text AS invalid FROM public.${quote(column.table)} WHERE ${quote(column.column_name)} IS DISTINCT FROM $${values.length}::${column.data_type}`,
    );
  }
  if (!parts.length) return [];
  const rows = (
    await client.query(
      `SELECT * FROM (${parts.join(' UNION ALL ')}) evolution_new_state ORDER BY subject COLLATE "C"`,
      values,
    )
  ).rows;
  guard(
    rows.every(row => row.invalid === '0'),
    'unexpected_evolution_backfill',
  );
  return rows;
}

async function freezeCheckedSource(source) {
  const directory = await mkdtemp(join(tmpdir(), 'daybook-evolution-'));
  try {
    await chmod(directory, 0o700);
    await mkdir(join(directory, 'meta'), { mode: 0o700 });
    await writeFile(join(directory, 'meta/_journal.json'), source.journalText, { mode: 0o600, flag: 'wx' });
    for (const file of source.files)
      await writeFile(join(directory, `${file.tag}.sql`), file.content, { mode: 0o600, flag: 'wx' });
    return directory;
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}
/** Testable private snapshot primitive; callers own removal of the returned directory. */
export async function freezeEvolutionArtifacts(through, artifacts) {
  return freezeCheckedSource(checkedArtifacts(artifacts, through));
}

/** Same path for an independently guarded QA client. The production CLI never accepts client, artifact or target overrides. */
export async function runEvolutionMigrationOperator(client, { mode = 'audit', through, artifacts } = {}) {
  guard(['audit', 'dry-run', 'apply'].includes(mode), 'invalid_operator_mode');
  const source = checkedArtifacts(artifacts ?? (await loadEvolutionMigrationArtifacts(through)), through),
    writing = mode !== 'audit';
  let active = false,
    snapshotDirectory,
    commitStarted = false;
  try {
    await client.query(
      writing ? 'BEGIN ISOLATION LEVEL READ COMMITTED' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    );
    active = true;
    await client.query(
      "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='45s'; SET LOCAL idle_in_transaction_session_timeout='60s'; SET LOCAL TIME ZONE 'UTC'; SET LOCAL search_path=public; SET LOCAL standard_conforming_strings=on",
    );
    const identity = (
      await client.query("SELECT current_database() AS name,current_setting('server_version_num') AS version")
    ).rows[0];
    guard(identity?.name === 'daybook_ticket', 'unexpected_database');
    if (Number(identity.version) >= 170000) await client.query("SET LOCAL transaction_timeout='180s'");
    if (writing) {
      guard(
        (
          await client.query(
            "SELECT pg_try_advisory_xact_lock(hashtextextended('daybook-evolution-migrations',0)) AS locked",
          )
        ).rows[0]?.locked === true,
        'another_migration_operator_is_running',
      );
      await client.query('LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE');
    }
    const count = validateEvolutionMigrationJournal(await journal(client), through),
      beforeColumns = await columns(client),
      beforeIndexes = await indexes(client),
      beforeConstraints = await constraints(client);
    if (writing) {
      await client.query(
        `LOCK TABLE ${[...beforeColumns.keys()].map(table => `public.${quote(table)}`).join(', ')} IN SHARE ROW EXCLUSIVE MODE`,
      );
      guard(
        JSON.stringify([...(await columns(client))]) === JSON.stringify([...beforeColumns]) &&
          JSON.stringify(await indexes(client)) === JSON.stringify(beforeIndexes) &&
          JSON.stringify(await constraints(client)) === JSON.stringify(beforeConstraints),
        'public_schema_changed_during_locking',
      );
    }
    verifySchema(beforeColumns, source, count);
    if (source.files.slice(7, count).some(file => file.plan.replacesAttachmentKind))
      guard(
        beforeConstraints.some(row => validKindConstraint(row, ['request', 'reply', 'note', 'contract'])),
        'unexpected_attachment_constraint_replacement',
      );
    if (source.files.slice(7, count).some(file => file.plan.replacesAuditAction))
      guard(
        beforeConstraints.some(row => validAuditConstraint(row, AUDIT_ACTIONS_AFTER)),
        'unexpected_audit_constraint_replacement',
      );
    verifyAppliedIndexes(beforeIndexes, source, count);
    verifyReviewedCatalog(beforeConstraints, beforeIndexes, source.files.slice(7, count));
    verifyReviewedColumns(beforeColumns, source.files.slice(7, count));
    verifyPendingCatalog(beforeConstraints, beforeIndexes, source.files.slice(Math.max(7, count)));
    const before = await fingerprints(client, beforeColumns),
      pending = source.files.slice(Math.max(7, count));
    if (mode === 'audit' || !pending.length) {
      await client.query('ROLLBACK');
      active = false;
      return {
        result: 'PASS',
        mode,
        through,
        pendingMigrations: pending.map(file => file.tag),
        committed: false,
        migration: pending.length ? 'pending' : 'already_applied_no_changes',
        fingerprints: before,
      };
    }
    if (pending.some(file => file.plan.replacesPushEndpoint))
      guard(
        beforeIndexes.some(
          row =>
            row.indexname === 'push_subscription_endpoint' &&
            row.tablename === 'pushSubscriptions' &&
            canonical(row.indexdef) === OLD_PUSH,
        ),
        'unexpected_push_index_replacement',
      );
    if (pending.some(file => file.plan.replacesAttachmentKind))
      guard(
        beforeConstraints.some(row => validKindConstraint(row, ['request', 'reply', 'note'])),
        'unexpected_attachment_constraint_replacement',
      );
    if (pending.some(file => file.plan.replacesAuditAction))
      guard(
        beforeConstraints.some(row => validAuditConstraint(row, AUDIT_ACTIONS_BEFORE)),
        'unexpected_audit_constraint_replacement',
      );
    snapshotDirectory = await freezeCheckedSource(source);
    const adapter = createMigrationSavepointClient(client);
    await migrate(drizzle({ client: adapter.client, logger: false }), { migrationsFolder: snapshotDirectory });
    adapter.assertReleased();
    guard(
      validateEvolutionMigrationJournal(await journal(client), through) === source.files.length,
      'evolution_journal_not_applied',
    );
    const afterColumns = await columns(client);
    verifyOriginals(beforeColumns, afterColumns, pending);
    verifySchema(afterColumns, source, source.files.length);
    const afterIndexes = await indexes(client),
      afterConstraints = await constraints(client);
    verifyIndexes(beforeIndexes, afterIndexes, pending);
    verifyConstraints(beforeConstraints, afterConstraints, pending);
    verifyReviewedCatalog(afterConstraints, afterIndexes, pending);
    verifyReviewedColumns(afterColumns, pending);
    verifyOnlyReviewedObjects(beforeConstraints, afterConstraints, beforeIndexes, afterIndexes, pending);
    guard(
      JSON.stringify(await fingerprints(client, beforeColumns)) === JSON.stringify(before),
      'original_data_preservation_failed',
    );
    const newState = await newStateCounts(client, pending);
    if (mode === 'apply') {
      commitStarted = true;
      await client.query('COMMIT');
    } else await client.query('ROLLBACK');
    active = false;
    return {
      result: 'PASS',
      mode,
      through,
      migration: mode === 'apply' ? 'applied' : 'would_apply',
      committed: mode === 'apply',
      appliedMigrations: pending.map(file => file.tag),
      originalColumnsUnchanged: true,
      preservedTables: beforeColumns.size,
      preservedRows: before.reduce((sum, row) => sum + BigInt(row.rows), 0n).toString(),
      fingerprints: before,
      newState,
    };
  } catch (error) {
    if (active) await client.query('ROLLBACK').catch(() => undefined);
    if (commitStarted) throw new MigrationOperatorError('commit_outcome_unknown');
    throw error;
  } finally {
    if (snapshotDirectory) await rm(snapshotDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
}
export function evolutionFailureReport(error) {
  const candidate = error?.code ?? error?.cause?.code,
    code =
      error instanceof MigrationOperatorError && /^[a-z][a-z0-9_]{0,99}$/.test(error.operatorCode)
        ? error.operatorCode
        : /^[0-9A-Z]{5}$/.test(candidate || '')
          ? candidate
          : 'operator_failed';
  return {
    result: 'FAIL',
    code,
    ...(code === 'commit_outcome_unknown' ? { committed: 'unknown', nextAction: 'audit_before_any_retry' } : {}),
  };
}
async function main() {
  const options = validateEvolutionCliArguments(process.argv.slice(2), process.env),
    artifacts = await loadEvolutionMigrationArtifacts(options.through),
    connectionString = validateEvolutionProductionTargets(process.env),
    client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 10000,
      query_timeout: 60000,
      application_name: `daybook-ticket-evolution-through-${options.through}-operator`,
    });
  try {
    await client.connect();
    console.log(JSON.stringify(await runEvolutionMigrationOperator(client, { ...options, artifacts })));
  } finally {
    await client.end().catch(() => undefined);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(error => {
    console.error(JSON.stringify(evolutionFailureReport(error)));
    process.exitCode = 1;
  });
