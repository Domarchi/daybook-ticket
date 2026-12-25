/**
 * F0 — Aislamiento entre workspaces y entre customerCompanies, con las funciones REALES de lib.
 * SERIAL, solo coordinador: corre ÚNICAMENTE en la base desechable del CI (`databaseCheckCi()`); sin rama QA, porque la
 * fila de auditoría de la exportación es de solo agregar y dejaría rastro permanente fuera de una base desechable.
 * Siembra dos workspaces ficticios (A y B), cada uno con dos customerCompanies, owner, admin, agente, cliente 'own',
 * cliente 'manager', otro cliente 'own' de la segunda empresa y un cliente sin empresa. Borra todo lo que crea.
 * Cada caso declarado con la función isolationCase es referenciado por scripts/tenant-isolation-manifest.ts; la prueba unitaria
 * scripts/tenant-isolation.test.ts falla si el manifiesto nombra un caso que aquí no existe.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { getPool } from '../db/index.ts';
import { Database } from '../db/database.ts';
import {
  canAccessTicket,
  getCustomerCompanies,
  getCustomerCompany,
  getMember,
  notificationRecipients,
  requireAdmin,
  requireStaff,
  resolveWorkspaceAccess,
  ticketAccessSql,
  validateMemberCompany,
} from '../lib/access.ts';
import { getSettings, getTicket } from '../lib/server.ts';
import { lockRequesterSnapshot } from '../lib/ticket-requester.ts';
import { NO_REQUESTER_SNAPSHOT } from '../lib/ticket-priority.ts';
import { listWorkspaceMembers, updateMember } from '../lib/members.ts';
import { createMemberArea, listMemberAreas, updateMemberArea } from '../lib/member-areas.ts';
import { applyMemberImport, previewMemberImport } from '../lib/member-import.ts';
import {
  getElevatedTickets,
  getTicketCounts,
  getTicketDepartments,
  getTicketPage,
  getConversationPage,
  getContactPage,
} from '../lib/ticket-search.ts';
import { parseTicketSearch } from '../lib/ticket-search-query.ts';
import { getTicketFeed } from '../lib/ticket-feed.ts';
import { getAlertsPage } from '../lib/alerts.ts';
import {
  getMessageContext,
  getTicketFiles,
  getTicketFollowers,
  searchTicketMessages,
} from '../lib/ticket-collaboration.ts';
import { downloadAttachment, previewAttachment } from '../lib/attachments.ts';
import { lockAccess, lockTicket, patchTicket, ticketEvents } from '../lib/ticket-mutations.ts';
import { readTicketPresence, heartbeatTicketPresence } from '../lib/ticket-presence.ts';
import { readPublicTicketProgress } from '../lib/ticket-presence-progress.ts';
import { ticketMailDelivery } from '../lib/mail-delivery.ts';
import { getSatisfactionReport, getTicketSatisfaction } from '../lib/satisfaction.ts';
import {
  deleteTicketView,
  listTicketTasks,
  parseOrganizationCatalogQuery,
  readOrganizationCatalog,
  readTicketOrganization,
  savedTicketViews,
  saveTicketView,
} from '../lib/work-organization.ts';
import { listTicketRelations } from '../lib/ticket-relations.ts';
import { getSavedReplies } from '../lib/saved-replies.ts';
import {
  createAssignmentRule,
  deleteAssignmentRule,
  listAgentAvailability,
  listAssignmentRules,
  updateAssignmentRule,
} from '../lib/assignment-rules.ts';
import { getAgentMetrics } from '../lib/agent-metrics.ts';
import { metricsDate, parseMetricsQuery, shiftMetricsDate } from '../lib/agent-metrics-model.ts';
import { getMonthlyMetrics } from '../lib/monthly-metrics.ts';
import { parseMonthlyMetricsQuery, periodIndexOf, shiftMonth } from '../lib/monthly-metrics-model.ts';
import { monthlyReportPeriod } from '../lib/knowledge-model.ts';
import {
  createMonthlyReport,
  getCompanyOperationalReport,
  getMonthlyReport,
  listMonthlyReports,
} from '../lib/company-reports.ts';
import {
  getKnowledge,
  getLegacyKnowledge,
  knowledgeWorkspaceArticles,
  listKnowledge,
  listLegacyKnowledge,
} from '../lib/knowledge.ts';
import { listEquipment, equipmentHistory, listOwnEquipment, listTicketEquipment } from '../lib/equipment-inventory.ts';
import { BUSINESS_EXPORT_TABLES, createBusinessExport } from '../lib/business-export.ts';
import {
  cancelCampaign,
  dismissPortalNotice,
  listCampaigns,
  portalNotices,
  previewCampaign,
  recordOptOut,
} from '../lib/control-campaigns.ts';
import { controlMemberAccess } from '../lib/control-access.ts';
import { inviteFromControl, listControlCompanies } from '../lib/control-invite.ts';
import { listControlAccounts } from '../lib/control-accounts.ts';
import { listControlJobs } from '../lib/control-jobs.ts';
import { listInvitationAccounts } from '../lib/invitation-reminders.ts';
import {
  getAutomationSettings,
  listAutomationExecutions,
  listAutomationRules,
  listAutomationRuleVersions,
  listTaskTemplates,
} from '../lib/automation.ts';
import { listFulfillments, listOwnFulfillments, readFulfillment } from '../lib/fulfillment.ts';
import {
  assetTicketHistory,
  getServiceReminderConfig,
  listServiceContext,
  listServiceReminders,
  readTicketServiceContext,
} from '../lib/service-context.ts';
import { getServicePolicy, listServicePolicies } from '../lib/service-policies.ts';
import { getEscalationPolicy } from '../lib/escalations.ts';
import { getSecurityHealth, listSecurityAudit } from '../lib/security.ts';
import { decideAccessRequests, pullApprovedInvitations, readAccessRequests } from '../lib/access-requests.ts';
import { filterDirectory } from '../lib/access-directory.ts';
import { previewUnclassified } from '../lib/ticket-backfill.ts';
import { getMailStatus, listNotifications } from '../lib/mail.ts';
import { getNotificationConfig } from '../lib/notification-config.ts';
import { getReminderHealth } from '../lib/reminders.ts';
import { getEvolutionFeatures } from '../lib/evolution-features.ts';
import { createLegacyServicePolicySnapshot } from '../lib/sla-policy.ts';
import { DEFAULT_SETTINGS } from '../lib/types.ts';
import { workspaceDeliveryContext } from '../lib/workspace-delivery.ts';
import { workspaceBrandByOwner } from '../lib/brand-identity.ts';
import { readLogo } from '../lib/brand-logo-store.ts';
import { getPushSubscriptionStatus } from '../lib/push.ts';
import { readDeskSummary, readRecap, readSuggestions } from '../lib/assistant-data.ts';
import { operatorGranted } from '../lib/workspace-model.ts';
import { databaseCheckCi } from './database-check-target.mjs';
import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';

const databaseCi = databaseCheckCi();
assert.ok(databaseCi, 'Esta prueba solo corre en la base desechable del CI (DAYBOOK_DATABASE_CI=1); nunca en QA.');
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'DAYBOOK_EMAIL_FROM', 'VAPID_PRIVATE_KEY'])
  assert.ok(!process.env[name], `${name} debe estar vacío.`);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 }),
  database = new Database(pool);
const run = randomUUID(),
  now = new Date().toISOString();

/** Private storage fake: counts reads so a denied file is never even opened. */
const files = new Map();
let storageReads = 0;
const storage = {
  async read(path) {
    storageReads++;
    const bytes = files.get(path);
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
  async remove() {},
};

function scope(label) {
  const ownerId = randomUUID(),
    organizationId = `qa-iso-${label}-${run}`,
    marker = `QA_ISOLATION_${label.toUpperCase()}_${run}`,
    companies = [randomUUID(), randomUUID()];
  const actor = (key, role, company = null, permission = 'own') => {
    const id = randomUUID(),
      userId = `qa-iso-user-${id}`;
    return {
      key,
      organizationId,
      ownerId,
      userId,
      role,
      member: {
        id,
        role,
        name: `${marker} ${key}`,
        email: `${id}@example.test`,
        status: 'active',
        hasAccount: true,
        customerCompanyId: company,
        companyAccess: permission,
        createdAt: now,
        updatedAt: now,
      },
    };
  };
  const actors = {
    owner: actor('owner', 'owner'),
    admin: actor('admin', 'admin'),
    agent: actor('agent', 'agent'),
    own1: actor('own1', 'client', companies[0]),
    manager1: actor('manager1', 'client', companies[0], 'manager'),
    own2: actor('own2', 'client', companies[1]),
    noCompany: actor('noCompany', 'client'),
  };
  return { label, ownerId, organizationId, marker, companies, actors, tickets: {}, messages: {}, attachments: {} };
}
const A = scope('a'),
  B = scope('b');
const owners = [A.ownerId, B.ownerId];
/**
 * I-7 (revisión F0b r2): a third workspace, seeded BEFORE seed(A), with no members, tickets or access of any kind. A
 * one-row read by "ownerId" that lost its filter takes the first row of its table; A's organization goes in before
 * B's and A's notificationSettings row is created by getTicketFeed in ticket-search-and-counts, long before the canary,
 * so only this decoy precedes A's rows there. Its ids sort before any random UUID and before qa-iso-<label>, so a join
 * ordered by key (merge join) also puts it first, and it has its own profile and settings for the LEFT JOINs.
 */
const DECOY = {
  ownerId: `000000000-qa-iso-decoy-${run}`,
  organizationId: `000000000-qa-iso-decoy-org-${run}`,
  marker: `QA_ISOLATION_DECOY_${run}`,
};
/** What the canary-reads case seeds (and the reads it runs may add), in an order its foreign keys allow deleting. */
const CANARY_TABLES = [
  // I-5 (revisión F0b r1): configuration, automation and request rows of seedConfig and crossConfig.
  'automationExecutions',
  'automationEvents',
  'automationRuleVersions',
  'automationRules',
  'taskTemplates',
  'automationSettings',
  'automationJobHealth',
  'servicePolicies',
  'escalationSettings',
  'accessRequests',
  'workspaceLogos',
  'pushSubscriptions',
  'serviceContextReminders',
  'serviceContextJobHealth',
  'serviceContextNotificationSettings',
  'notificationJobHealth',
  'settings',
  'ticketFollowers',
  'ticketAssetLinks',
  'ticketFulfillment',
  'ticketRelations',
  'ticketTasks',
  'ticketOrganization',
  'ticketEvents',
  'mailOutbox',
  'ticketSatisfaction',
  'ticketSlaOutcomes',
  'savedReplies',
  'companyMonthlyReports',
  'operations',
  'workOrganizationRevisions',
  'workOrganizationCatalog',
  'evolutionFeatures',
];

const query = fields => parseTicketSearch(new URLSearchParams(fields));
const request = workspaceId => new Request(`https://qa.example.test/api/workspaces/${workspaceId}/tickets`);
const deniedWith = status => error => {
  assert.equal(error?.status, status, `Se esperaba ${status} y llegó ${error?.status}: ${error?.message}`);
  return true;
};
/** F1: whether `key` is a property name anywhere in the JSON of `value` (what a response would serialize). */
const hasKeyDeep = (value, key) => {
  const walk = node =>
    Array.isArray(node)
      ? node.some(walk)
      : node !== null &&
        typeof node === 'object' &&
        Object.entries(node).some(([name, item]) => name === key || walk(item));
  return walk(JSON.parse(JSON.stringify(value ?? null)));
};
const ids = items => items.map(item => item.id).sort((left, right) => left - right);
const sorted = values => [...values].sort((left, right) => left - right);
const passed = [];
async function isolationCase(name, work) {
  await work();
  passed.push(name);
}
/** F1: the people a CSV import or an approved access request created in A, with their invitations and equipment. */
async function removeImportedMembers(ids) {
  if (!ids.length) return;
  await pool.query('UPDATE "accessRequests" SET "memberId"=NULL WHERE "memberId"=ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM invitations WHERE "memberId"=ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM "customerAssets" WHERE "assignedContactMemberId"=ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM members WHERE id=ANY($1::text[])', [ids]);
}

/** F6: a message (reply or note) and a status change, the two kinds of activity «días con actividad» counts. */
const insertMessage =
  'INSERT INTO messages("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt") VALUES($1,$2,\'QA\',$3,$4,$5,$6,$7) RETURNING id';
const insertStatusEvent =
  'INSERT INTO "ticketEvents"(id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt") VALUES($1,$2,$3,$4,$5,\'status\',\'open\',\'resolved\',$6)';
const MONTHLY_AGENT = ['memberId', 'publicReplies', 'resolutions', 'slaMet', 'slaBreached', 'activeDays'];
const byMemberId = (left, right) => (left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0);
const monthlyAgentFields = row => Object.fromEntries(MONTHLY_AGENT.map(field => [field, row[field]]));
/** What getMonthlyMetrics returns that the isolation checks compare by value. */
const monthlyActual = report => ({
  scope: report.scope,
  memberId: report.memberId,
  balance: report.balance.map(month => ({
    month: month.month,
    created: month.created,
    resolutions: month.resolutions,
    slaMet: month.slaMet,
    slaBreached: month.slaBreached,
    unattributedResolutions: month.unattributedResolutions,
    loweredPriority: month.loweredPriority,
    agents: month.agents.map(monthlyAgentFields).sort(byMemberId),
  })),
  coverage: report.coverage,
});
/** F2: «Prioridad bajada»: an outcome solved with a lower priority than it was created with (both recorded). */
const PRIORITY_ORDER = ['low', 'normal', 'high', 'urgent'];
const loweredOutcome = row =>
  row.initialPriority !== null &&
  row.finalPriority !== null &&
  PRIORITY_ORDER.indexOf(row.initialPriority) > PRIORITY_ORDER.indexOf(row.finalPriority);
/**
 * F6: the monthly balance of workspace `s`, from SQL filtered by s's "ownerId" only (and the ticket of each row in the
 * same workspace), never from lib/monthly-metrics.ts. Months and Santiago days are grouped here in TypeScript with
 * periodIndexOf and metricsDate. `run(sql, values)` is pool.query, or a client inside an open transaction. With
 * `person` (the agent asking, or the one an admin chose): only that row, their own resolutions and SLA, no team figures.
 */
async function monthlyExpected(run, s, query, { person = null, scope = person ? 'self' : 'team' } = {}) {
  const { periods } = query;
  const range = [s.ownerId, periods[0].fromInstant, periods.at(-1).untilInstant];
  const rows = async (sql, values = range) => (await run(sql, values)).rows;
  const tickets = await rows(
    'SELECT "createdAt" FROM tickets WHERE "ownerId"=$1 AND "createdAt">=$2 AND "createdAt"<$3',
  );
  const outcomes = await rows(
    `SELECT o."actorMemberId" AS id,o."resolvedAt",o."dueAt",o."initialPriority",o."finalPriority" FROM "ticketSlaOutcomes" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId"
     WHERE o."ownerId"=$1 AND o."resolvedAt">=$2 AND o."resolvedAt"<$3`,
  );
  const messages = await rows(
    `SELECT m."authorMemberId" AS id,m.kind,m."createdAt" AS at FROM messages m JOIN tickets t ON t.id=m."ticketId" AND t."ownerId"=m."ownerId"
     WHERE m."ownerId"=$1 AND m.kind IN ('reply','note') AND m."authorRole" IN ('owner','admin','agent') AND m."authorMemberId" IS NOT NULL
       AND m."createdAt">=$2 AND m."createdAt"<$3`,
  );
  const statuses = await rows(
    `SELECT e."actorMemberId" AS id,e."createdAt" AS at FROM "ticketEvents" e JOIN tickets t ON t.id=e."ticketId" AND t."ownerId"=e."ownerId"
     WHERE e."ownerId"=$1 AND e.action='status' AND e."actorMemberId" IS NOT NULL AND e."createdAt">=$2 AND e."createdAt"<$3`,
  );
  const staff = await rows(
    `SELECT id FROM members WHERE "ownerId"=$1 AND "organizationId"=$2 AND role IN ('owner','admin','agent') ORDER BY id`,
    [s.ownerId, s.organizationId],
  );
  const unmeasured = await rows(
    `SELECT t."assigneeMemberId" AS id FROM tickets t WHERE t."ownerId"=$1 AND t.status='resolved'
     AND NOT EXISTS (SELECT 1 FROM "ticketSlaOutcomes" o WHERE o."ownerId"=$1 AND o."ticketId"=t.id)`,
    [s.ownerId],
  );
  const inMonth = (index, at) => periodIndexOf(periods, at) === index;
  const met = row => row.resolvedAt <= row.dueAt;
  const balance = periods.map((period, index) => {
    const solved = outcomes.filter(row => inMonth(index, row.resolvedAt));
    const acts = [...messages, ...statuses].filter(row => inMonth(index, row.at));
    const agentOf = id => {
      const own = solved.filter(row => row.id === id);
      return {
        memberId: id,
        publicReplies: acts.filter(row => row.id === id && row.kind === 'reply').length,
        resolutions: own.length,
        slaMet: own.filter(met).length,
        slaBreached: own.filter(row => !met(row)).length,
        activeDays: new Set(acts.filter(row => row.id === id).map(row => metricsDate(new Date(row.at)))).size,
      };
    };
    if (person) {
      const own = agentOf(person);
      return {
        month: period.month,
        created: null,
        resolutions: own.resolutions,
        slaMet: own.slaMet,
        slaBreached: own.slaBreached,
        unattributedResolutions: null,
        loweredPriority: null,
        agents: staff.some(row => row.id === person) ? [own] : [],
      };
    }
    return {
      month: period.month,
      created: tickets.filter(row => inMonth(index, row.createdAt)).length,
      resolutions: solved.length,
      slaMet: solved.filter(met).length,
      slaBreached: solved.filter(row => !met(row)).length,
      unattributedResolutions: solved.filter(row => row.id === null).length,
      loweredPriority: solved.filter(loweredOutcome).length,
      agents: staff.map(row => agentOf(row.id)).sort(byMemberId),
    };
  });
  const historical = person ? unmeasured.filter(row => row.id === person).length : unmeasured.length;
  return {
    scope,
    memberId: person,
    balance,
    coverage: { historicalResolvedWithoutMeasurement: historical },
  };
}

/**
 * How each workspace's four tickets look. A keeps the plain shape (all open, unassigned, 'Soporte', 'normal'). B is
 * distinguishable in aggregates without text too: its own department carrying B's marker, and states, priorities and
 * an assignee A does not have, so a count, a sum or a department list inflated by B differs from A's exact value.
 */
const TICKET_SHAPES = {
  a: () => ({}),
  b: s => ({
    own1: { department: `${s.marker} depto`, priority: 'urgent' },
    manager1: { department: `${s.marker} depto`, priority: 'high', assignee: s.actors.agent },
    own2: { department: `${s.marker} depto`, priority: 'low', status: 'resolved' },
    noCompany: { department: `${s.marker} depto`, priority: 'urgent', status: 'closed' },
  }),
};

async function seed(s) {
  const shapes = TICKET_SHAPES[s.label](s);
  await pool.query('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    s.organizationId,
    s.ownerId,
    `QA aislamiento ${s.label}`,
    now,
  ]);
  await seedQaWorkspaceProfiles(pool, [s.ownerId]);
  for (const [index, company] of s.companies.entries())
    await pool.query(
      'INSERT INTO "customerCompanies"(id,"organizationId","ownerId",name,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$5)',
      [company, s.organizationId, s.ownerId, `${s.marker} empresa ${index + 1}`, now],
    );
  for (const actor of Object.values(s.actors))
    await pool.query(
      'INSERT INTO members(id,"organizationId","ownerId","userId",email,name,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,\'active\',$8,$9,$10,$10)',
      [
        actor.member.id,
        s.organizationId,
        s.ownerId,
        actor.userId,
        actor.member.email,
        actor.member.name,
        actor.role,
        actor.member.customerCompanyId,
        actor.member.companyAccess,
        now,
      ],
    );
  // F1 (migration 0023): an active and an archived area with the marker, and own1 with a job title, an area and a
  // category. own2, manager1 and noCompany keep the defaults (Normal, no job title, no area).
  s.area = randomUUID();
  s.archivedArea = randomUUID();
  for (const [id, name, archived] of [
    [s.area, `${s.marker} área`, false],
    [s.archivedArea, `${s.marker} área archivada`, true],
  ])
    await pool.query(
      'INSERT INTO "memberAreas"(id,"ownerId",name,archived,version,"createdAt","updatedAt") VALUES($1,$2,$3,$4,0,$5,$5)',
      [id, s.ownerId, name, archived, now],
    );
  await pool.query('UPDATE members SET "userTier"=\'high\',"jobTitle"=$1,"areaId"=$2 WHERE id=$3 AND "ownerId"=$4', [
    `${s.marker} cargo`,
    s.area,
    s.actors.own1.member.id,
    s.ownerId,
  ]);
  Object.assign(s.actors.own1.member, { jobTitle: `${s.marker} cargo`, areaId: s.area });
  // One ticket per client: own1 and manager1 share company 1, own2 is company 2, noCompany has none.
  for (const key of ['own1', 'manager1', 'own2', 'noCompany']) {
    const requester = s.actors[key];
    const shape = { department: 'Soporte', status: 'open', priority: 'normal', assignee: null, ...shapes[key] };
    const ticket = (
      await pool.query(
        'INSERT INTO tickets("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,status,priority,"assigneeMemberId",assignee,"createdAt","updatedAt","dueAt") VALUES($1,$2,$3,\'QA aislamiento\',$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$12) RETURNING id',
        [
          s.ownerId,
          randomUUID(),
          `${s.marker} ticket ${key}`,
          requester.member.email,
          requester.member.id,
          requester.member.customerCompanyId,
          shape.department,
          shape.status,
          shape.priority,
          shape.assignee?.member.id ?? null,
          shape.assignee?.member.name ?? '',
          now,
        ],
      )
    ).rows[0].id;
    s.tickets[key] = ticket;
    const message = (
      await pool.query(
        'INSERT INTO messages("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt") VALUES($1,$2,\'QA\',$3,\'client\',$4,\'request\',$5) RETURNING id',
        [s.ownerId, ticket, requester.member.id, `${s.marker} mensaje ${key}`, now],
      )
    ).rows[0].id;
    s.messages[key] = message;
  }
  const note = (
    await pool.query(
      'INSERT INTO messages("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt") VALUES($1,$2,\'QA\',$3,\'agent\',$4,\'note\',$5) RETURNING id',
      [s.ownerId, s.tickets.own1, s.actors.agent.member.id, `${s.marker} nota interna`, now],
    )
  ).rows[0].id;
  s.messages.note = note;
  const bytes = Buffer.from(`${s.marker} archivo`),
    attachment = randomUUID(),
    pathname = `qa-isolation/${attachment}`;
  files.set(pathname, bytes);
  await pool.query(
    'INSERT INTO attachments(id,"ownerId","memberId","draftId","ticketId","messageId",kind,pathname,name,"contentType",size,status,"expiresAt","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,\'request\',$7,$8,\'text/plain\',$9,\'attached\',$10,$10,$10)',
    [
      attachment,
      s.ownerId,
      s.actors.own1.member.id,
      randomUUID(),
      s.tickets.own1,
      s.messages.own1,
      pathname,
      `${s.marker}.txt`,
      bytes.length,
      now,
    ],
  );
  s.attachments.own1 = attachment;
  s.article = (
    await pool.query(
      'INSERT INTO articles("ownerId",title,category,body,"createdAt","updatedAt") VALUES($1,$2,\'QA\',$3,$4,$4) RETURNING id',
      [s.ownerId, `${s.marker} artículo`, `${s.marker} cuerpo`, now],
    )
  ).rows[0].id;
  s.asset = randomUUID();
  await pool.query(
    'INSERT INTO "customerAssets"(id,"ownerId","companyId",name,"assetTag","assignedContactMemberId","reminderBaselineAt","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$7,$7)',
    [
      s.asset,
      s.ownerId,
      s.companies[0],
      `${s.marker} equipo`,
      `QA-${s.label}-${run.slice(0, 8)}`,
      s.actors.own1.member.id,
      now,
    ],
  );
  s.view = randomUUID();
  await pool.query(
    'INSERT INTO "savedTicketViews"(id,"ownerId","memberId",name,"filtersJson",version,"createdAt","updatedAt") VALUES($1,$2,$3,$4,\'{}\',0,$5,$5)',
    [s.view, s.ownerId, s.actors.agent.member.id, `${s.marker} vista`, now],
  );
  s.rule = randomUUID();
  await pool.query(
    'INSERT INTO "assignmentRules"(id,"ownerId",name,"customerCompanyId",department,enabled,position,"agentMemberIdsJson",version,"createdAt","updatedAt") VALUES($1,$2,$3,$4,NULL,false,100,$5,0,$6,$6)',
    [s.rule, s.ownerId, `${s.marker} regla`, s.companies[0], JSON.stringify([s.actors.agent.member.id]), now],
  );
  // E3 comunicados (migration 0022): one sent portal notice per workspace, addressed to own1 and agent only.
  s.campaign = randomUUID();
  await pool.query(
    `INSERT INTO "controlCampaigns"(id,"ownerId",kind,subject,body,"shortText",audience,"sendMail","sendPortal","sendPush",status,"scheduledAt","createdAt","updatedAt")
     VALUES($1,$2,'info',$3,$3,$4,'{"type":"all","companyId":null}',false,true,false,'sent',$5,$5,$5)`,
    [s.campaign, s.ownerId, `${s.marker} comunicado`, `${s.marker} aviso`, now],
  );
  for (const key of ['own1', 'agent'])
    await pool.query(
      'INSERT INTO "controlCampaignRecipients"("campaignId","ownerId","memberId","createdAt") VALUES($1,$2,$3,$4)',
      [s.campaign, s.ownerId, s.actors[key].member.id, now],
    );
}

/** The decoy's rows, in the tables the one-row reads of the canary scan (see DECOY). Draft, so no job picks it up. */
async function seedDecoy() {
  await pool.query('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    DECOY.organizationId,
    DECOY.ownerId,
    `${DECOY.marker} organización`,
    now,
  ]);
  await pool.query(
    'INSERT INTO "workspaceProfiles"("workspaceId","ownerId",state,"brandName","limitsJson","createdAt","updatedAt") VALUES($1,$2,\'draft\',$3,\'{}\',$4,$4)',
    [DECOY.organizationId, DECOY.ownerId, `${DECOY.marker} perfil`, now],
  );
  await pool.query('INSERT INTO "settings"("ownerId",data) VALUES($1,$2)', [
    DECOY.ownerId,
    JSON.stringify({ brandName: `${DECOY.marker} marca` }),
  ]);
  await pool.query(
    'INSERT INTO "notificationSettings"("ownerId","alertsActivatedAt","remindersEnabled","remindersActivatedAt") VALUES($1,$2,false,NULL)',
    [DECOY.ownerId, now],
  );
}

/** What A must never be able to change in B (and vice versa). */
async function fingerprint(s) {
  const read = async (sql, values = [s.ownerId]) => (await pool.query(sql, values)).rows;
  return {
    // F2 (0024): the priority, its source and the requester snapshot are part of what A must never change in B.
    tickets: await read(
      'SELECT id,subject,status,"assigneeMemberId","updatedAt",version,priority,"prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName" FROM tickets WHERE "ownerId"=$1 ORDER BY id',
    ),
    slaOutcomes: await read(
      'SELECT id,"ticketId","initialPriority","finalPriority" FROM "ticketSlaOutcomes" WHERE "ownerId"=$1 ORDER BY id',
    ),
    messages: await read('SELECT id,body,kind FROM messages WHERE "ownerId"=$1 ORDER BY id'),
    attachments: await read('SELECT id,status,"ticketId" FROM attachments WHERE "ownerId"=$1 ORDER BY id'),
    views: await read('SELECT id,name,version FROM "savedTicketViews" WHERE "ownerId"=$1 ORDER BY id'),
    rules: await read('SELECT id,name,enabled,version FROM "assignmentRules" WHERE "ownerId"=$1 ORDER BY id'),
    presence: await read('SELECT "memberId","ticketId" FROM "ticketPresence" WHERE "ownerId"=$1 ORDER BY 1,2'),
    members: await read(
      'SELECT id,role,status,"customerCompanyId","companyAccess","userTier","jobTitle","areaId" FROM members WHERE "ownerId"=$1 ORDER BY id',
    ),
    areas: await read('SELECT id,name,archived,version FROM "memberAreas" WHERE "ownerId"=$1 ORDER BY id'),
    articles: await read('SELECT id,title,body FROM articles WHERE "ownerId"=$1 ORDER BY id'),
    assets: await read('SELECT id,name,"companyId",archived FROM "customerAssets" WHERE "ownerId"=$1 ORDER BY id'),
    campaigns: await read(
      'SELECT id,status,"portalUntil","updatedAt" FROM "controlCampaigns" WHERE "ownerId"=$1 ORDER BY id',
    ),
    noticeRecipients: await read(
      'SELECT "campaignId","memberId","portalSeenAt","portalDismissedAt" FROM "controlCampaignRecipients" WHERE "ownerId"=$1 ORDER BY 1,2',
    ),
    optOuts: await read('SELECT "memberId" FROM "communicationOptOuts" WHERE "ownerId"=$1 ORDER BY 1'),
  };
}

try {
  await seedDecoy();
  await seed(A);
  await seed(B);
  const untouchedB = await fingerprint(B);
  const allTicketsOf = s => sorted(Object.values(s.tickets));

  await isolationCase('workspace-url-membership', async () => {
    const agentA = A.actors.agent;
    const resolved = await resolveWorkspaceAccess(
      { userId: agentA.userId },
      request(A.organizationId),
      { allowSecuritySetup: true },
      database,
    );
    assert.equal(resolved.ownerId, A.ownerId);
    assert.equal(resolved.role, 'agent');
    // The URL chooses the scope, never the identity: a member of A asking for B is refused before any read.
    await assert.rejects(
      resolveWorkspaceAccess(
        { userId: agentA.userId },
        request(B.organizationId),
        { allowSecuritySetup: true },
        database,
      ),
      deniedWith(403),
    );
    // A REAL platform operator (granted through DAYBOOK_PLATFORM_OPERATOR_USER_IDS, read on every call) without
    // membership has no content access to either workspace. The setting is restored even if the case fails.
    const operator = `qa-iso-operator-${run}`,
      previousOperators = process.env.DAYBOOK_PLATFORM_OPERATOR_USER_IDS;
    process.env.DAYBOOK_PLATFORM_OPERATOR_USER_IDS = operator;
    try {
      assert.ok(operatorGranted({ userId: operator }), 'La identidad de la prueba sí es operador de plataforma.');
      for (const s of [A, B])
        for (const options of [{}, { allowSecuritySetup: true }])
          await assert.rejects(
            resolveWorkspaceAccess({ userId: operator }, request(s.organizationId), options, database),
            deniedWith(403),
            `operador → ${s.label}`,
          );
    } finally {
      if (previousOperators === undefined) delete process.env.DAYBOOK_PLATFORM_OPERATOR_USER_IDS;
      else process.env.DAYBOOK_PLATFORM_OPERATOR_USER_IDS = previousOperators;
    }
  });

  await isolationCase('staff-sees-own-workspace-only', async () => {
    for (const [s, other] of [
      [A, B],
      [B, A],
    ])
      for (const key of ['owner', 'admin', 'agent']) {
        const page = await getTicketPage(s.actors[key], query({}));
        assert.deepEqual(ids(page.items), allTicketsOf(s), `${s.label}.${key}`);
        assert.ok(!JSON.stringify(page).includes(other.marker));
      }
  });

  await isolationCase('tickets-by-id', async () => {
    for (const key of ['owner', 'admin', 'agent', 'own1', 'manager1'])
      for (const ticket of Object.values(B.tickets))
        await assert.rejects(getTicket(A.actors[key], ticket), deniedWith(404), `A.${key} → B#${ticket}`);
    assert.equal((await getTicket(A.actors.agent, A.tickets.own1)).id, A.tickets.own1);
  });

  await isolationCase('ticket-mutation-gate', async () => {
    const agentA = A.actors.agent;
    await assert.rejects(patchTicket(agentA, B.tickets.own1, { status: 'resolved' }), deniedWith(404));
    await assert.rejects(patchTicket(A.actors.admin, B.tickets.own2, { priority: 'urgent' }), deniedWith(404));
    await assert.rejects(patchTicket(agentA, B.tickets.manager1, { expectedVersion: 0 }, true), deniedWith(404));
    await assert.rejects(
      database.transaction(tx => lockTicket(tx, agentA, B.tickets.noCompany)),
      deniedWith(404),
    );
    // Inside one workspace the same gate keeps a client's view: a stale role cannot patch.
    await assert.rejects(patchTicket(A.actors.own1, A.tickets.manager1, { status: 'resolved' }), deniedWith(403));
  });

  await isolationCase('ticket-patch-foreign-ids', async () => {
    // A real ticket of A, patched by its own staff with member and company ids of B in the body
    // (lib/ticket-mutations.ts: assignee, requester and company lookups filtered by the context ownerId).
    const target = A.tickets.own1;
    const row = async () =>
      (await pool.query('SELECT * FROM tickets WHERE id=$1 AND "ownerId"=$2', [target, A.ownerId])).rows[0];
    const events = async () =>
      (
        await pool.query('SELECT count(*)::int AS n FROM "ticketEvents" WHERE "ownerId"=$1 AND "ticketId"=$2', [
          A.ownerId,
          target,
        ])
      ).rows[0].n;
    const before = await row(),
      eventsBefore = await events();
    const refused = (status, message) => error => {
      assert.equal(error?.status, status, `Se esperaba ${status} y llegó ${error?.status}: ${error?.message}`);
      assert.equal(error.message, message);
      return true;
    };
    const staffB = [B.actors.owner, B.actors.admin, B.actors.agent].map(actor => actor.member.id);
    const clientsB = ['own1', 'manager1', 'own2', 'noCompany'].map(key => B.actors[key].member.id);
    for (const actor of [A.actors.owner, A.actors.admin, A.actors.agent]) {
      for (const assigneeMemberId of staffB)
        await assert.rejects(
          patchTicket(actor, target, { assigneeMemberId, expectedVersion: before.version }),
          refused(400, 'Selecciona un agente activo.'),
          `${actor.key}: responsable de B`,
        );
      for (const requesterMemberId of clientsB)
        await assert.rejects(
          patchTicket(actor, target, { requesterMemberId }),
          refused(400, 'Selecciona una cuenta de cliente habilitada.'),
          `${actor.key}: solicitante de B`,
        );
    }
    for (const customerCompanyId of B.companies)
      await assert.rejects(
        patchTicket(A.actors.admin, target, { customerCompanyId }),
        refused(400, 'Selecciona una empresa válida.'),
        'admin: empresa de B',
      );
    // An agent cannot move companies at all: the role check answers before any lookup.
    await assert.rejects(
      patchTicket(A.actors.agent, target, { customerCompanyId: B.companies[0] }),
      refused(403, 'Solo los administradores pueden cambiar la empresa.'),
    );
    // A legitimate change travelling with an id of B is refused as a whole: nothing is half-applied.
    await assert.rejects(
      patchTicket(A.actors.admin, target, { priority: 'urgent', requesterMemberId: B.actors.own1.member.id }),
      refused(400, 'Selecciona una cuenta de cliente habilitada.'),
    );
    await assert.rejects(
      patchTicket(A.actors.admin, target, { subject: 'Cambio colado', customerCompanyId: B.companies[1] }),
      refused(400, 'Selecciona una empresa válida.'),
    );
    assert.deepEqual(await row(), before, 'El ticket de A no cambió.');
    assert.equal(await events(), eventsBefore, 'Ningún evento quedó registrado en el ticket de A.');
    assert.deepEqual(await fingerprint(B), untouchedB, 'Ningún intento desde A cambió datos de B.');
  });

  await isolationCase('ticket-search-and-counts', async () => {
    const agentA = A.actors.agent;
    assert.equal((await getTicketPage(agentA, query({ q: B.marker }))).total, 0);
    assert.equal((await getTicketPage(agentA, query({ q: A.marker }))).total, 4);
    // Exact values from A's seed (four open, unassigned 'Soporte' tickets due at seed time): B's four tickets, its
    // department, states and assignee would change at least one of these numbers.
    // A's tickets are all 'normal': B's open urgent/high tickets (own1, manager1 assigned to B's agent) would make
    // «Prioridad alta» non-zero.
    const seeded = {
      all: 4,
      active: 4,
      unassigned: 4,
      inProgress: 0,
      resolved: 0,
      closed: 0,
      mine: 0,
      overdue: 4,
      elevated: 0,
      mineInProgress: 0,
      mineResolved: 0,
      mineOverdue: 0,
      mineElevated: 0,
    };
    assert.deepEqual(await getTicketCounts(agentA), seeded);
    assert.equal((await getTicketPage(agentA, query({ queue: 'open', priority: 'elevated' }))).total, 0);
    assert.deepEqual(await getElevatedTickets(agentA), []);
    // Positive control: the same read in B returns B's two open high/urgent tickets (not the closed urgent one).
    assert.deepEqual(ids(await getElevatedTickets(B.actors.agent)), sorted([B.tickets.own1, B.tickets.manager1]));
    // The client of A never reaches «Prioridad alta»: refused before reading, and its feed has no such field.
    await assert.rejects(getElevatedTickets(A.actors.own1), deniedWith(403));
    const portalFeed = await getTicketFeed(A.actors.own1);
    assert.equal(portalFeed.elevatedTickets, undefined);
    assert.equal(portalFeed.ticketCounts.elevated, 0, 'solo los tickets de su alcance: own1 es normal en esta etapa');
    assert.deepEqual(await getTicketDepartments(agentA), [{ department: 'Soporte', total: 4 }]);
    const feed = await getTicketFeed(agentA);
    assert.deepEqual(ids(feed.tickets), allTicketsOf(A));
    assert.deepEqual(feed.ticketCounts, seeded);
    assert.deepEqual(feed.ticketDepartments, [{ department: 'Soporte', total: 4 }]);
    assert.equal(feed.ticketPage.total, 4);
    assert.ok(!JSON.stringify(feed).includes(B.marker));
    const contacts = await getContactPage(A.actors.admin, 50);
    const emails = contacts.items.map(item => item.email);
    for (const actor of Object.values(B.actors)) assert.ok(!emails.includes(actor.member.email));
    assert.ok(!JSON.stringify(contacts).includes(B.marker));
  });

  await isolationCase('messages-and-conversation', async () => {
    const agentA = A.actors.agent;
    await assert.rejects(getConversationPage(agentA, B.tickets.own1), deniedWith(404));
    await assert.rejects(getMessageContext(agentA, B.tickets.own1, B.messages.own1), deniedWith(404));
    // A real ticket of A paired with a message id of B finds nothing.
    await assert.rejects(getMessageContext(agentA, A.tickets.own1, B.messages.own1), deniedWith(404));
    await assert.rejects(
      searchTicketMessages(agentA, B.tickets.own1, { q: 'mensaje', cursor: null, limit: 10 }),
      deniedWith(404),
    );
    assert.equal(
      (await searchTicketMessages(agentA, A.tickets.own1, { q: B.marker, cursor: null, limit: 10 })).total,
      0,
    );
    // Inside A, a client never reads another person's conversation nor an internal note.
    await assert.rejects(getConversationPage(A.actors.own1, A.tickets.manager1), deniedWith(404));
    await assert.rejects(getMessageContext(A.actors.own1, A.tickets.own1, A.messages.note), deniedWith(404));
  });

  await isolationCase('attachments-by-id', async () => {
    const before = storageReads;
    for (const key of ['admin', 'agent', 'own1', 'manager1']) {
      await assert.rejects(downloadAttachment(A.actors[key], B.attachments.own1, database, storage), deniedWith(404));
      await assert.rejects(previewAttachment(A.actors[key], B.attachments.own1, database, storage), deniedWith(404));
    }
    await assert.rejects(downloadAttachment(A.actors.own2, A.attachments.own1, database, storage), deniedWith(404));
    assert.equal(storageReads, before, 'Un adjunto denegado nunca se lee del almacenamiento privado.');
    await assert.rejects(getTicketFiles(A.actors.agent, B.tickets.own1, new URLSearchParams()), deniedWith(404));
    const own = await downloadAttachment(A.actors.own1, A.attachments.own1, database, storage);
    assert.equal(Buffer.from(await own.arrayBuffer()).toString(), `${A.marker} archivo`);
  });

  await isolationCase('presence', async () => {
    await pool.query(
      'INSERT INTO "ticketPresence"("ownerId","ticketId","memberId","tabId",activity,"updatedAt","expiresAt") VALUES($1,$2,$3,$4,\'viewing\',$5,$6)',
      [
        B.ownerId,
        B.tickets.own1,
        B.actors.agent.member.id,
        randomUUID(),
        now,
        new Date(Date.now() + 60000).toISOString(),
      ],
    );
    await assert.rejects(readTicketPresence(database, A.actors.agent, B.tickets.own1), deniedWith(404));
    await assert.rejects(
      heartbeatTicketPresence(database, A.actors.agent, B.tickets.own1, { tabId: randomUUID(), activity: 'viewing' }),
      deniedWith(404),
    );
    const mine = await readTicketPresence(database, A.actors.agent, A.tickets.own1);
    assert.ok(!JSON.stringify(mine).includes(B.marker));
    assert.equal(
      (await pool.query('SELECT count(*)::int AS n FROM "ticketPresence" WHERE "ownerId"=$1', [A.ownerId])).rows[0].n,
      0,
    );
    await pool.query('DELETE FROM "ticketPresence" WHERE "ownerId"=$1', [B.ownerId]);
  });

  await isolationCase('saved-views', async () => {
    const agentA = A.actors.agent;
    // Positive control: A's agent does see its own view, by id and by name; without it the negative check is empty.
    const mine = await savedTicketViews(agentA);
    assert.deepEqual(
      mine.map(view => view.id),
      [A.view],
    );
    assert.equal(mine[0].name, `${A.marker} vista`);
    assert.deepEqual(
      (await savedTicketViews(B.actors.agent)).map(view => view.id),
      [B.view],
    );
    assert.ok(!mine.some(view => view.id === B.view));
    await assert.rejects(saveTicketView(agentA, { name: 'Ajena', filters: {} }, B.view, 0), deniedWith(404));
    await assert.rejects(deleteTicketView(agentA, B.view, 0), deniedWith(409));
    // Even inside A, another member's personal view is not reachable by id.
    await assert.rejects(deleteTicketView(A.actors.admin, A.view, 0), deniedWith(409));
  });

  await isolationCase('assignment-rules-and-availability', async () => {
    const adminA = A.actors.admin,
      rule = { name: 'QA ajena', customerCompanyId: null, department: null, enabled: false, position: 100 };
    assert.deepEqual(
      (await listAssignmentRules(adminA)).map(item => item.id),
      [A.rule],
    );
    await assert.rejects(
      createAssignmentRule(adminA, { ...rule, agentMemberIds: [B.actors.agent.member.id] }),
      deniedWith(400),
    );
    await assert.rejects(
      createAssignmentRule(adminA, {
        ...rule,
        customerCompanyId: B.companies[0],
        agentMemberIds: [A.actors.agent.member.id],
      }),
      deniedWith(400),
    );
    await assert.rejects(updateAssignmentRule(adminA, B.rule, { enabled: false, expectedVersion: 0 }), deniedWith(404));
    await assert.rejects(deleteAssignmentRule(adminA, B.rule, 0), deniedWith(404));
    // agentAvailability.memberId is a global key without ownerId: a corrupted row that points a member of B at A
    // must stay invisible to A and must not leak its values into B (reads join a."ownerId"=m."ownerId").
    await pool.query(
      'INSERT INTO "agentAvailability"("memberId","ownerId",available,capacity,version,"updatedAt") VALUES($1,$2,false,7,3,$3)',
      [B.actors.agent.member.id, A.ownerId, now],
    );
    try {
      // Positive: A's whole staff (owner, admin, agent: lib/assignment-rules.ts lists all three), nobody else.
      const inA = await listAgentAvailability(adminA);
      assert.deepEqual(
        inA.map(item => item.memberId).sort(),
        [A.actors.owner.member.id, A.actors.admin.member.id, A.actors.agent.member.id].sort(),
      );
      const inB = (await listAgentAvailability(B.actors.admin)).find(
        item => item.memberId === B.actors.agent.member.id,
      );
      assert.equal(inB.capacity, 20);
      assert.equal(inB.available, true);
      assert.equal(inB.version, 0);
    } finally {
      await pool.query('DELETE FROM "agentAvailability" WHERE "memberId"=$1', [B.actors.agent.member.id]);
    }
  });

  await isolationCase('agent-metrics', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Give each workspace one open ticket assigned to its agent (rolled back below), so the report has content.
      for (const s of [A, B])
        await client.query('UPDATE tickets SET "assigneeMemberId"=$1,assignee=$2 WHERE id=$3 AND "ownerId"=$4', [
          s.actors.agent.member.id,
          s.actors.agent.member.name,
          s.tickets.own1,
          s.ownerId,
        ]);
      const period = { ...parseMetricsQuery(new URLSearchParams()), includeTests: true };
      const report = await getAgentMetrics(client, A.actors.admin, period);
      // Positive control: exactly A's staff, and A's agent carries A's open ticket (not B's as well).
      assert.deepEqual(
        report.agents.map(row => row.memberId).sort(),
        [A.actors.owner.member.id, A.actors.admin.member.id, A.actors.agent.member.id].sort(),
      );
      const open = Object.fromEntries(report.agents.map(row => [row.memberId, row.currentOpen]));
      assert.equal(open[A.actors.agent.member.id], 1);
      assert.equal(open[A.actors.owner.member.id], 0);
      assert.ok(report.agents.every(row => row.name.startsWith(A.marker)));
      const text = JSON.stringify(report);
      assert.ok(!text.includes(B.marker) && !text.includes(B.ownerId));
      await assert.rejects(
        getAgentMetrics(client, A.actors.admin, { ...period, companyId: B.companies[0] }),
        deniedWith(400),
      );
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  await isolationCase('monthly-metrics', async () => {
    // F6 — Balance mensual. A's balance counts only A's tickets, resolutions and activity, even when B has a reply and a
    // status change on a ticket of A, by A's agent, on another day (a corrupted cross reference). Rolled back below.
    const client = await pool.connect();
    const run = (sql, values) => client.query(sql, values);
    try {
      await client.query('BEGIN');
      const agent = A.actors.agent.member.id;
      const yesterday = new Date(Date.parse(now) - 26 * 3600000).toISOString();
      const reply = (s, body, at) =>
        client.query(insertMessage, [s.ownerId, A.tickets.own1, agent, 'agent', body, 'reply', at]);
      await reply(A, `${A.marker} respuesta`, now);
      await reply(B, `${B.marker} respuesta cruzada`, yesterday);
      const status = [randomUUID(), B.ownerId, A.tickets.own1, agent, `${B.marker} estado`, yesterday];
      await client.query(insertStatusEvent, status);
      const month = metricsDate(new Date()).slice(0, 7);
      const query = parseMonthlyMetricsQuery(
        new URLSearchParams({ from: shiftMonth(month, -1), months: '2', includeTests: 'true' }),
      );
      const report = await getMonthlyMetrics(client, A.actors.admin, query);
      assert.deepEqual(monthlyActual(report), await monthlyExpected(run, A, query));
      // Positive control: exactly A's staff in every month, A's tickets created this month and a day of A's agent.
      const team = [A.actors.owner.member.id, A.actors.admin.member.id, agent].sort();
      for (const balance of report.balance)
        assert.deepEqual(balance.agents.map(row => row.memberId).sort(), team, balance.month);
      const current = report.balance.at(-1);
      assert.ok(current.created > 0, 'A tiene tickets creados este mes');
      assert.ok(current.agents.find(row => row.memberId === agent).activeDays >= 1, 'activeDays del agente de A');
      assert.ok(report.balance.every(balance => balance.agents.every(row => row.name.startsWith(A.marker))));
      const text = JSON.stringify(report);
      for (const value of [B.marker, B.ownerId, B.organizationId, ...B.companies])
        assert.ok(!text.includes(value), `El balance de A trae ${value}`);
      // And B's balance, read by B's admin, has none of A.
      const inB = await getMonthlyMetrics(client, B.actors.admin, query);
      assert.deepEqual(monthlyActual(inB), await monthlyExpected(run, B, query));
      assert.ok(!JSON.stringify(inB).includes(A.marker));
      // Permissions. A person of B, asked by A's admin, is «not of this workspace» (400), like an unknown id.
      const withMember = id =>
        parseMonthlyMetricsQuery(
          new URLSearchParams({ from: shiftMonth(month, -1), months: '2', includeTests: 'true', memberId: id }),
        );
      for (const actor of [A.actors.owner, A.actors.admin])
        await assert.rejects(getMonthlyMetrics(client, actor, withMember(B.actors.agent.member.id)), deniedWith(400));
      // A's admin can choose A's agent: only that row.
      const chosenExpected = await monthlyExpected(run, A, query, { person: agent, scope: 'member' });
      const chosen = await getMonthlyMetrics(client, A.actors.admin, withMember(agent));
      assert.deepEqual(monthlyActual(chosen), chosenExpected);
      // A's agent sees only their own row: alone, asking for A's admin, and asking for B's agent.
      const own = await monthlyExpected(run, A, query, { person: agent });
      for (const id of [null, A.actors.admin.member.id, B.actors.agent.member.id]) {
        const asked = id === null ? query : withMember(id);
        const mine = await getMonthlyMetrics(client, A.actors.agent, asked);
        assert.deepEqual(monthlyActual(mine), own, `agente de A con memberId ${id}`);
        assert.ok(mine.balance.every(balance => balance.agents.every(row => row.memberId === agent)));
        assert.ok(!JSON.stringify(mine).includes(A.actors.admin.member.id), 'nada del admin en lo del agente');
      }
      // Clients of A: 403, with or without memberId.
      for (const actor of [A.actors.own1, A.actors.manager1])
        for (const asked of [query, withMember(agent)])
          await assert.rejects(getMonthlyMetrics(client, actor, asked), deniedWith(403));
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  await isolationCase('customer-companies-and-members', async () => {
    const adminA = A.actors.admin;
    assert.deepEqual((await getCustomerCompanies(adminA)).map(company => company.id).sort(), [...A.companies].sort());
    await assert.rejects(getCustomerCompany(adminA, B.companies[0]), deniedWith(400));
    // A body that carries a company id of B inside A is refused.
    await assert.rejects(
      validateMemberCompany(adminA, { role: 'client', customerCompanyId: B.companies[1], companyAccess: 'own' }),
      deniedWith(400),
    );
    for (const actor of Object.values(B.actors))
      await assert.rejects(getMember(adminA, actor.member.id), deniedWith(404));
    assert.deepEqual(
      (await getCustomerCompanies(A.actors.own2)).map(company => company.id),
      [A.companies[1]],
    );
  });

  await isolationCase('member-areas', async () => {
    // F1: the catalog. A's administrator sees A's two areas (active first) and nothing of B.
    assert.deepEqual(
      (await listMemberAreas(A.actors.admin)).map(area => area.id),
      [A.area, A.archivedArea],
    );
    // A client only their own area, as { id, name }; a client without an area, none.
    assert.deepEqual(await listMemberAreas(A.actors.own1), [{ id: A.area, name: `${A.marker} área` }]);
    assert.deepEqual(await listMemberAreas(A.actors.manager1), []);
    // B's area through A's administrator: 404, the same as an unknown id. An agent cannot create an area.
    for (const id of [B.area, randomUUID()])
      await assert.rejects(
        updateMemberArea(A.actors.admin, id, { expectedVersion: 0, name: `${A.marker} renombrada` }),
        deniedWith(404),
      );
    await assert.rejects(createMemberArea(A.actors.agent, { name: `${A.marker} nueva` }), deniedWith(403));
    // The composite foreign key members(areaId, ownerId) → memberAreas(id, ownerId) refuses B's area for a person of A
    // even without the API (the constraint is NOT VALID, which still checks every new write).
    await assert.rejects(
      pool.query('UPDATE members SET "areaId"=$1 WHERE id=$2 AND "ownerId"=$3', [
        B.area,
        A.actors.own2.member.id,
        A.ownerId,
      ]),
      error => error?.code === '23503',
    );
    // B's administrator on a person of A: 404, as if it did not exist.
    await assert.rejects(
      updateMember(B.actors.admin, A.actors.own2.member.id, { jobTitle: `${B.marker} cargo` }),
      deniedWith(404),
    );
    // A's administrator: B's area (400, read by A's ownerId FOR SHARE), an archived area for somebody new (400) and a
    // job title for the team (400, user accounts only).
    await assert.rejects(updateMember(A.actors.admin, A.actors.own2.member.id, { areaId: B.area }), deniedWith(400));
    await assert.rejects(
      updateMember(A.actors.admin, A.actors.own2.member.id, { areaId: A.archivedArea }),
      deniedWith(400),
    );
    await assert.rejects(
      updateMember(A.actors.admin, A.actors.agent.member.id, { jobTitle: `${A.marker} supervisor` }),
      deniedWith(400),
    );
    // Positive control: A's area, a job title and a category for A's person, answered to the team with the category.
    const target = A.actors.own2.member.id;
    const { member } = await updateMember(A.actors.admin, target, {
      areaId: A.area,
      jobTitle: `${A.marker} cargo 2`,
      userTier: 'low',
    });
    assert.deepEqual([member.areaId, member.jobTitle, member.userTier], [A.area, `${A.marker} cargo 2`, 'low']);
    // The audit keeps the old and the new category and area; of the job title, only that it changed (I-1).
    const audit = (
      await pool.query(
        `SELECT "detailJson" FROM "securityAudit" WHERE "ownerId"=$1 AND "targetId"=$2 AND action='member_permissions_changed' AND "detailJson" IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1`,
        [A.ownerId, target],
      )
    ).rows[0];
    assert.deepEqual(JSON.parse(audit.detailJson), {
      attributes: {
        userTier: { before: 'normal', after: 'low' },
        jobTitle: { changed: true },
        areaId: { before: null, after: A.area },
      },
    });
    // The administration's list carries the category of A's people (m-5: an agent's carries the people, the job title
    // and the area, never the category); a client receives no people at all.
    const team = await listWorkspaceMembers(A.actors.admin);
    assert.equal(team.find(row => row.id === target)?.userTier, 'low');
    assert.equal(team.find(row => row.id === A.actors.own1.member.id)?.userTier, 'high');
    assert.ok(!JSON.stringify(team).includes(B.marker));
    const agentTeam = await listWorkspaceMembers(A.actors.agent);
    assert.deepEqual(
      agentTeam.map(row => row.id),
      team.map(row => row.id),
    );
    assert.equal(agentTeam.find(row => row.id === target)?.jobTitle, `${A.marker} cargo 2`);
    assert.ok(!hasKeyDeep(agentTeam, 'userTier'), 'Un agente recibe la categoría (userTier).');
    assert.deepEqual(await listWorkspaceMembers(A.actors.own1), []);
    // Restore own2 to the defaults the later cases expect.
    await updateMember(A.actors.admin, target, { areaId: null, jobTitle: null, userTier: 'normal' });
    // The CSV import (preview, nothing written): an area is matched against A's ACTIVE areas only, so B's area and an
    // archived area of A are unknown areas, a problem of the row; A's own active area passes (positive control).
    const tag = run.slice(0, 8).toUpperCase();
    const importCsv = area =>
      [
        'Nombre;Correo;Empresa;Celular;ID del equipo;Tipo de equipo;N° de serie;Cargo;Área;Categoría',
        `Importada ${tag};importada-${run}@example.test;${A.marker} empresa 1;9 1234 5678;QA-IMP-${tag};Mouse;S-IMP-${tag};Analista;${area};Alta`,
      ].join('\n');
    for (const csv of [importCsv(`${B.marker} área`), importCsv(`${A.marker} área archivada`)]) {
      const preview = await previewMemberImport(A.actors.admin, { csv, createMissingCompanies: false });
      assert.equal(preview.summary.withProblems, 1);
      assert.match(preview.rows[0].problems.join(' '), /no existe en este espacio/);
      assert.equal(preview.rows[0].areaId, null);
    }
    const ownImport = await previewMemberImport(A.actors.admin, {
      csv: importCsv(`${A.marker} área`),
      createMissingCompanies: false,
    });
    assert.deepEqual(ownImport.rows[0].problems, []);
    assert.deepEqual(
      [ownImport.rows[0].areaId, ownImport.rows[0].userTier, ownImport.rows[0].jobTitle],
      [A.area, 'high', 'Analista'],
    );
    assert.deepEqual(await fingerprint(B), untouchedB, 'member-areas no cambia nada de B.');
  });

  await isolationCase('member-attributes-audit', async () => {
    // I-1 (revisión F1 r1): securityAudit is immutable (security_audit_immutable) and erasing a person clears their job
    // title, so no audit row may carry the text of a job title, only that it changed. A change of the title through
    // the API and a CSV import with titles; then every column of every audit row of A is searched for the texts.
    const tag = `AUD${run.slice(0, 8).toUpperCase()}`;
    const titles = [`${tag} jefa de bodega`, `${tag} gerenta`, `${tag} importada 1`, `${tag} importada 2`];
    const emails = [1, 2].map(n => `auditada-${n}-${run}@example.test`);
    const target = A.actors.own2.member.id;
    try {
      await updateMember(A.actors.admin, target, { jobTitle: titles[0], userTier: 'high' });
      await updateMember(A.actors.admin, target, { jobTitle: titles[1] });
      await updateMember(A.actors.admin, target, { jobTitle: null, userTier: 'normal' });
      const csv = [
        'Nombre;Correo;Empresa;Celular;ID del equipo;Tipo de equipo;N° de serie;Cargo;Área;Categoría',
        ...[1, 2].map(
          n =>
            `Auditada ${tag} ${n};${emails[n - 1]};${A.marker} empresa 1;9 1234 5678;QA-AUD-${tag}-${n};Mouse;S-AUD-${tag}-${n};${titles[n + 1]};${A.marker} área;Alta`,
        ),
      ].join('\n');
      const result = await applyMemberImport(A.actors.admin, { csv, createMissingCompanies: false });
      assert.ok(!('blocked' in result), JSON.stringify(result));
      // Positive control: the people do keep their titles (members is where erasure clears them).
      const imported = (
        await pool.query(
          'SELECT id,"jobTitle","areaId","userTier" FROM members WHERE "ownerId"=$1 AND email=ANY($2::text[]) ORDER BY email',
          [A.ownerId, emails],
        )
      ).rows;
      assert.deepEqual(
        imported.map(row => [row.jobTitle, row.areaId, row.userTier]),
        [
          [titles[2], A.area, 'high'],
          [titles[3], A.area, 'high'],
        ],
      );
      // Every audit row of A, every column as text: none carries any title, this case's or member-areas' one.
      const rows = (
        await pool.query('SELECT row_to_json(a)::text AS text FROM "securityAudit" a WHERE a."ownerId"=$1', [A.ownerId])
      ).rows;
      assert.ok(rows.length > 0);
      for (const title of [...titles, `${A.marker} cargo 2`])
        assert.ok(!rows.some(row => row.text.includes(title)), `La auditoría guarda el cargo «${title}».`);
      // What it does keep: the change of the title as «changed», the category and the area with both values.
      const details = async memberId =>
        (
          await pool.query(
            `SELECT "detailJson" FROM "securityAudit" WHERE "ownerId"=$1 AND "targetId"=$2 AND action='member_permissions_changed' AND "detailJson" IS NOT NULL`,
            [A.ownerId, memberId],
          )
        ).rows.map(row => JSON.parse(row.detailJson));
      const changedTitle = { attributes: { jobTitle: { changed: true } } };
      const ownDetails = await details(target);
      assert.ok(
        ownDetails.some(
          detail =>
            JSON.stringify(detail) ===
            JSON.stringify({
              attributes: { userTier: { before: 'normal', after: 'high' }, jobTitle: { changed: true } },
            }),
        ),
      );
      assert.ok(ownDetails.some(detail => JSON.stringify(detail) === JSON.stringify(changedTitle)));
      for (const person of imported)
        assert.deepEqual(await details(person.id), [
          {
            attributes: {
              userTier: { before: 'normal', after: 'high' },
              jobTitle: { changed: true },
              areaId: { before: null, after: A.area },
            },
          },
        ]);
    } finally {
      const created = (
        await pool.query('SELECT id FROM members WHERE "ownerId"=$1 AND email=ANY($2::text[])', [A.ownerId, emails])
      ).rows.map(row => row.id);
      await removeImportedMembers(created);
      await pool.query('UPDATE members SET "jobTitle"=NULL,"userTier"=\'normal\',"areaId"=NULL WHERE id=$1', [target]);
    }
    assert.deepEqual(await fingerprint(B), untouchedB, 'member-attributes-audit no cambia nada de B.');
  });

  await isolationCase('member-attributes-import-and-requests', async () => {
    // m-9 (revisión F1 r1): the SPEC acceptance «importar 20 usuarios y verlos filtrados», through the real import and
    // the real list of /api/workspace, filtered as «Directorio de accesos» does (filterDirectory) and by SQL; then the
    // job title an access request carried, pre-filled on approval, by both paths (typed email and form pickup).
    const tag = `IMP${run.slice(0, 8).toUpperCase()}`;
    const header = 'Nombre;Correo;Empresa;Celular;ID del equipo;Tipo de equipo;N° de serie;Cargo;Área;Categoría';
    const emails = Array.from({ length: 20 }, (_, index) => `importada-${index + 1}-${run}@example.test`);
    const requestEmails = [1, 2, 3].map(n => `solicitud-${n}-${run}@example.test`);
    const requestIds = [];
    let second = null;
    try {
      second = await createMemberArea(A.actors.admin, { name: `${A.marker} área dos` });
      // 8 people in A's area, 7 in the second one, 5 without; categories Alta, baja, NORMAL and empty (Normal).
      const plan = emails.map((email, index) => ({
        email,
        line: [
          `Importada ${tag} ${index + 1}`,
          email,
          `${A.marker} empresa ${1 + (index % 2)}`,
          '9 1234 5678',
          `QA-IMP-${tag}-${index + 1}`,
          'Mouse',
          `S-IMP-${tag}-${index + 1}`,
          `${tag} cargo ${index + 1}`,
          index < 8 ? `${A.marker} área` : index < 15 ? `${A.marker} área dos` : '',
          ['Alta', 'baja', 'NORMAL', ''][index % 4],
        ].join(';'),
        areaId: index < 8 ? A.area : index < 15 ? second.id : null,
        userTier: ['high', 'low', 'normal', 'normal'][index % 4],
        jobTitle: `${tag} cargo ${index + 1}`,
      }));
      const csv = [header, ...plan.map(row => row.line)].join('\n');
      const preview = await previewMemberImport(A.actors.admin, { csv, createMissingCompanies: false });
      assert.equal(preview.summary.withProblems, 0, JSON.stringify(preview.rows.map(row => row.problems)));
      const result = await applyMemberImport(A.actors.admin, { csv, createMissingCompanies: false });
      assert.ok(!('blocked' in result), JSON.stringify(result));
      assert.equal(result.invitations.length, 20);

      // The list of /api/workspace as A's administrator, filtered as the directory does.
      const team = await listWorkspaceMembers(A.actors.admin);
      assert.equal(team.filter(member => emails.includes(member.email)).length, 20);
      const areaNames = new Map((await listMemberAreas(A.actors.admin)).map(area => [area.id, area.name]));
      const shown = (list, options) =>
        filterDirectory(list, { filter: 'client', search: tag, companyNames: new Map(), areaNames, ...options })
          .map(member => member.email)
          .sort();
      const planned = keep =>
        plan
          .filter(keep)
          .map(row => row.email)
          .sort();
      const byArea = [
        [A.area, 8],
        [second.id, 7],
        ['none', 5],
      ];
      for (const [area, size] of byArea) {
        const expected = planned(row => (area === 'none' ? !row.areaId : row.areaId === area));
        assert.equal(expected.length, size);
        assert.deepEqual(shown(team, { area }), expected, `área ${area}`);
      }
      for (const [tier, size] of [
        ['high', 5],
        ['low', 5],
        ['normal', 10],
      ]) {
        const expected = planned(row => row.userTier === tier);
        assert.equal(expected.length, size);
        assert.deepEqual(shown(team, { tier }), expected, `categoría ${tier}`);
      }
      assert.deepEqual(
        shown(team, { area: A.area, tier: 'high' }),
        planned(row => row.areaId === A.area && row.userTier === 'high'),
      );
      // The search finds a job title and an area by name.
      assert.deepEqual(
        filterDirectory(team, { filter: 'all', search: `${tag} cargo 20`, companyNames: new Map(), areaNames }).map(
          member => member.email,
        ),
        [emails[19]],
      );
      assert.deepEqual(
        filterDirectory(team, { filter: 'all', search: `${A.marker} área dos`, companyNames: new Map(), areaNames })
          .map(member => member.email)
          .sort(),
        planned(row => row.areaId === second.id),
      );
      // The same by query, straight from members by A's ownerId.
      const grouped = (
        await pool.query(
          `SELECT coalesce("areaId",'none') AS area,"userTier",count(*)::int AS n FROM members
            WHERE "ownerId"=$1 AND email=ANY($2::text[]) GROUP BY 1,2`,
          [A.ownerId, emails],
        )
      ).rows;
      const plannedGroups = new Map();
      for (const row of plan) {
        const key = `${row.areaId ?? 'none'}:${row.userTier}`;
        plannedGroups.set(key, (plannedGroups.get(key) ?? 0) + 1);
      }
      assert.deepEqual(new Map(grouped.map(row => [`${row.area}:${row.userTier}`, row.n])), plannedGroups);
      // An agent filters by area, never by category (m-5): the same people of the area, no category anywhere.
      const agentTeam = await listWorkspaceMembers(A.actors.agent);
      assert.deepEqual(
        shown(agentTeam, { area: A.area }),
        planned(row => row.areaId === A.area),
      );
      assert.ok(!hasKeyDeep(agentTeam, 'userTier'));
      // Nothing of it in B.
      assert.ok(!(await listWorkspaceMembers(B.actors.admin)).some(member => emails.includes(member.email)));

      // Access requests: R1 without an email (the administrator types one, the invitation is created at once), R2
      // and R3 with the form's email (approved, then picked up by the form script). R1 and R2 carry a job title with
      // spaces around it; R3 none.
      const request = async (name, email, jobTitle) => {
        const id = randomUUID();
        await pool.query(
          `INSERT INTO "accessRequests"(id,"ownerId","organizationId",source,"externalId",name,email,"jobTitle","companyId",status,"createdAt","updatedAt")
           VALUES($1,$2,$3,'form',$4,$5,$6,$7,$8,'pending',$9,$9)`,
          [id, A.ownerId, A.organizationId, `qa-f1-${id}`, name, email, jobTitle, A.companies[0], now],
        );
        requestIds.push(id);
        return id;
      };
      const requestTitles = [`${tag} jefa de compras`, `${tag} analista de terreno`];
      const r1 = await request(`Solicitud ${tag} 1`, null, `  ${requestTitles[0]}  `);
      const r2 = await request(`Solicitud ${tag} 2`, requestEmails[1], ` ${requestTitles[1]}`);
      const r3 = await request(`Solicitud ${tag} 3`, requestEmails[2], null);
      const typed = await decideAccessRequests(A.actors.admin, {
        decision: 'ticket',
        items: [{ id: r1, companyId: null, email: requestEmails[0] }],
      });
      assert.equal(typed.invitation?.email, requestEmails[0]);
      const approved = await decideAccessRequests(A.actors.admin, {
        decision: 'ticket',
        items: [
          { id: r2, companyId: null, email: null },
          { id: r3, companyId: null, email: null },
        ],
      });
      assert.equal(approved.approved, 2);
      const pulled = await pullApprovedInvitations(
        { ownerId: A.ownerId, organizationId: A.organizationId, mode: 'on', connectedBy: A.actors.admin.member.id },
        10,
      );
      assert.deepEqual(
        pulled.invitations
          .map(item => item.email)
          .filter(email => requestEmails.includes(email))
          .sort(),
        [requestEmails[1], requestEmails[2]].sort(),
      );
      const invited = (
        await pool.query(
          'SELECT id,email,"jobTitle","userTier","areaId" FROM members WHERE "ownerId"=$1 AND email=ANY($2::text[]) ORDER BY email',
          [A.ownerId, requestEmails],
        )
      ).rows;
      // The job title, trimmed; the category and the area stay the defaults.
      assert.deepEqual(
        invited.map(row => [row.email, row.jobTitle, row.userTier, row.areaId]),
        [
          [requestEmails[0], requestTitles[0], 'normal', null],
          [requestEmails[1], requestTitles[1], 'normal', null],
          [requestEmails[2], null, 'normal', null],
        ],
      );
      const requests = (
        await pool.query(
          'SELECT id,status,"memberId" FROM "accessRequests" WHERE id=ANY($1::text[]) AND "ownerId"=$2',
          [requestIds, A.ownerId],
        )
      ).rows;
      assert.ok(requests.every(row => row.status === 'invited' && invited.some(member => member.id === row.memberId)));
      // The pre-filled title is audited as «changed» only (I-1); without a title, no detail at all.
      const detailOf = async memberId =>
        (
          await pool.query(
            `SELECT "detailJson" FROM "securityAudit" WHERE "ownerId"=$1 AND "targetId"=$2 AND "detailJson" IS NOT NULL`,
            [A.ownerId, memberId],
          )
        ).rows.map(row => JSON.parse(row.detailJson));
      for (const member of invited.slice(0, 2))
        assert.deepEqual(await detailOf(member.id), [{ attributes: { jobTitle: { changed: true } } }]);
      assert.deepEqual(await detailOf(invited[2].id), []);
      const auditText = (
        await pool.query('SELECT row_to_json(a)::text AS text FROM "securityAudit" a WHERE a."ownerId"=$1', [A.ownerId])
      ).rows.map(row => row.text);
      for (const title of [...requestTitles, `${tag} cargo`])
        assert.ok(!auditText.some(text => text.includes(title)), `La auditoría guarda el cargo «${title}».`);
    } finally {
      if (requestIds.length)
        await pool.query('DELETE FROM "accessRequests" WHERE id=ANY($1::text[]) AND "ownerId"=$2', [
          requestIds,
          A.ownerId,
        ]);
      const created = (
        await pool.query('SELECT id FROM members WHERE "ownerId"=$1 AND email=ANY($2::text[])', [
          A.ownerId,
          [...emails, ...requestEmails],
        ])
      ).rows.map(row => row.id);
      await removeImportedMembers(created);
      if (second) await pool.query('DELETE FROM "memberAreas" WHERE id=$1 AND "ownerId"=$2', [second.id, A.ownerId]);
    }
    assert.deepEqual(await fingerprint(B), untouchedB, 'member-attributes-import-and-requests no cambia nada de B.');
  });

  await isolationCase('articles', async () => {
    const agentA = A.actors.agent;
    const page = await listLegacyKnowledge(agentA, {}, database);
    assert.ok(page.items.some(item => item.id === A.article));
    assert.ok(!page.items.some(item => item.id === B.article));
    assert.equal((await listLegacyKnowledge(agentA, { q: B.marker }, database)).items.length, 0);
    await assert.rejects(getLegacyKnowledge(agentA, B.article, database), deniedWith(404));
  });

  await isolationCase('equipment', async () => {
    const agentA = A.actors.agent;
    const inventory = JSON.stringify(await listEquipment(agentA));
    assert.ok(inventory.includes(A.asset));
    assert.ok(!inventory.includes(B.asset) && !inventory.includes(B.marker));
    await assert.rejects(equipmentHistory(agentA, B.asset), deniedWith(404));
  });

  await isolationCase('client-own-scope', async () => {
    const own = A.actors.own1;
    assert.deepEqual(ids((await getTicketPage(own, query({}))).items), [A.tickets.own1]);
    // Same company, other requester: an 'own' client never sees it.
    await assert.rejects(getTicket(own, A.tickets.manager1), deniedWith(404));
    assert.deepEqual(ids((await getTicketPage(A.actors.own2, query({}))).items), [A.tickets.own2]);
    assert.equal((await getTicketPage(own, query({ q: 'nota interna' }))).total, 0);
  });

  await isolationCase('client-manager-scope', async () => {
    const manager = A.actors.manager1;
    assert.deepEqual(
      ids((await getTicketPage(manager, query({}))).items),
      sorted([A.tickets.own1, A.tickets.manager1]),
    );
    await assert.rejects(getTicket(manager, A.tickets.own2), deniedWith(404));
    await assert.rejects(getTicket(manager, A.tickets.noCompany), deniedWith(404));
    assert.deepEqual(
      (await getCustomerCompanies(manager)).map(company => company.id),
      [A.companies[0]],
    );
  });

  await isolationCase('client-without-company', async () => {
    const lonely = A.actors.noCompany;
    assert.deepEqual(ids((await getTicketPage(lonely, query({}))).items), [A.tickets.noCompany]);
    for (const key of ['own1', 'manager1', 'own2'])
      await assert.rejects(getTicket(lonely, A.tickets[key]), deniedWith(404));
  });

  await isolationCase('access-rule-equivalence', async () => {
    // canAccessTicket (TypeScript) and ticketAccessSql (SQL) must agree for every actor × ticket of both workspaces.
    const rows = (
      await pool.query(
        'SELECT id,"ownerId","requesterMemberId","customerCompanyId" FROM tickets WHERE "ownerId"=ANY($1::text[]) ORDER BY id',
        [owners],
      )
    ).rows;
    assert.equal(rows.length, 8);
    for (const s of [A, B])
      for (const actor of Object.values(s.actors)) {
        const scoped = ticketAccessSql(actor, 't', 1);
        const visible = (
          await pool.query(
            `SELECT id FROM tickets t WHERE ${scoped.sql} AND t."ownerId"=ANY($${scoped.values.length + 1}::text[]) ORDER BY id`,
            [...scoped.values, owners],
          )
        ).rows.map(row => row.id);
        const expected = rows.filter(row => canAccessTicket(actor, row)).map(row => row.id);
        assert.deepEqual(visible, expected, `${s.label}.${actor.key}`);
        assert.ok(
          visible.every(id => Object.values(s.tickets).includes(id)),
          `${s.label}.${actor.key} ve otro workspace`,
        );
      }
  });

  await isolationCase('business-export', async () => {
    const exported = await createBusinessExport(A.actors.admin, database, storage);
    assert.equal(exported.organizationId, A.organizationId);
    for (const table of exported.tables)
      for (const row of table.rows)
        if ('ownerId' in row) assert.equal(row.ownerId, A.ownerId, `${table.name} exporta filas de otro workspace`);
    const text = JSON.stringify(exported);
    assert.ok(!text.includes(B.ownerId) && !text.includes(B.marker) && !text.includes(B.organizationId));
    assert.ok(exported.files.every(file => file.attachmentId !== B.attachments.own1));
    // Positive control: the archive does carry A's content, table by table, and A's file with its bytes.
    const table = name => {
      const found = exported.tables.find(item => item.name === name);
      assert.ok(found, `La exportación no trae la tabla ${name}.`);
      return found.rows;
    };
    assert.deepEqual(sorted(table('tickets').map(row => Number(row.id))), allTicketsOf(A).map(Number));
    assert.deepEqual(
      table('customerCompanies')
        .map(row => row.id)
        .sort(),
      [...A.companies].sort(),
    );
    assert.deepEqual(
      table('members')
        .map(row => row.id)
        .sort(),
      Object.values(A.actors)
        .map(actor => actor.member.id)
        .sort(),
    );
    assert.deepEqual(
      sorted(table('messages').map(row => Number(row.id))),
      sorted(Object.values(A.messages).map(Number)),
    );
    assert.deepEqual(
      table('articles').map(row => Number(row.id)),
      [Number(A.article)],
    );
    assert.deepEqual(
      table('savedTicketViews').map(row => row.id),
      [A.view],
    );
    assert.deepEqual(
      exported.files.map(file => file.attachmentId),
      [A.attachments.own1],
    );
    assert.equal(Buffer.from(exported.files[0].base64, 'base64').toString(), `${A.marker} archivo`);
    assert.ok(text.includes(A.marker));
  });

  await isolationCase('owner-role-scope', async () => {
    // The owner is the widest role inside a workspace; none of that reach may cross to the other one.
    for (const [s, other] of [
      [A, B],
      [B, A],
    ]) {
      const owner = s.actors.owner;
      const resolved = await resolveWorkspaceAccess(
        { userId: owner.userId },
        request(s.organizationId),
        { allowSecuritySetup: true },
        database,
      );
      assert.equal(resolved.ownerId, s.ownerId);
      assert.equal(resolved.role, 'owner');
      await assert.rejects(
        resolveWorkspaceAccess(
          { userId: owner.userId },
          request(other.organizationId),
          { allowSecuritySetup: true },
          database,
        ),
        deniedWith(403),
        `owner ${s.label} → URL de ${other.label}`,
      );
      assert.deepEqual(ids((await getTicketPage(owner, query({}))).items), allTicketsOf(s), `owner ${s.label}`);
      for (const ticket of Object.values(other.tickets))
        await assert.rejects(getTicket(owner, ticket), deniedWith(404), `owner ${s.label} → #${ticket}`);
      await assert.rejects(patchTicket(owner, other.tickets.own1, { priority: 'urgent' }), deniedWith(404));
      for (const actor of Object.values(other.actors))
        await assert.rejects(getMember(owner, actor.member.id), deniedWith(404));
      assert.deepEqual((await getCustomerCompanies(owner)).map(company => company.id).sort(), [...s.companies].sort());
    }
    const ownerA = A.actors.owner;
    // Only owner and admin may move a ticket's company; a company of B is refused for the owner too.
    await assert.rejects(patchTicket(ownerA, A.tickets.own1, { customerCompanyId: B.companies[0] }), deniedWith(400));
    const exported = await createBusinessExport(ownerA, database, storage);
    assert.equal(exported.organizationId, A.organizationId);
    for (const table of exported.tables)
      for (const row of table.rows)
        if ('ownerId' in row) assert.equal(row.ownerId, A.ownerId, `owner: ${table.name} exporta otro workspace`);
    assert.ok(!JSON.stringify(exported).includes(B.marker));
    assert.deepEqual(
      exported.files.map(file => file.attachmentId),
      [A.attachments.own1],
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const period = { ...parseMetricsQuery(new URLSearchParams()), includeTests: true };
      const report = await getAgentMetrics(client, ownerA, period);
      assert.ok(report.agents.some(row => row.memberId === ownerA.member.id));
      assert.ok(!JSON.stringify(report).includes(B.marker));
      await assert.rejects(getAgentMetrics(client, ownerA, { ...period, companyId: B.companies[0] }), deniedWith(400));
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  await isolationCase('owner-unique-invariant', async () => {
    // Several company checks filter by ownerId alone (e.g. lib/ticket-mutations.ts); that equals filtering by
    // organizationId only because organizations."ownerId" is unique. Keep that invariant pinned.
    await assert.rejects(
      pool.query('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,\'QA duplicado\',$3)', [
        `qa-iso-dup-${run}`,
        A.ownerId,
        now,
      ]),
      error => error.code === '23505',
    );
  });

  await isolationCase('live-membership-change', async () => {
    // A manager moved to the other company keeps an old context in memory: every read must use the live row.
    const stale = A.actors.manager1;
    await pool.query('UPDATE members SET "customerCompanyId"=$1 WHERE id=$2 AND "ownerId"=$3', [
      A.companies[1],
      stale.member.id,
      A.ownerId,
    ]);
    try {
      assert.equal((await getTicketPage(stale, query({}))).total, 0);
      await assert.rejects(getTicket(stale, A.tickets.own1), deniedWith(404));
      await assert.rejects(downloadAttachment(stale, A.attachments.own1, database, storage), deniedWith(404));
    } finally {
      await pool.query('UPDATE members SET "customerCompanyId"=$1 WHERE id=$2 AND "ownerId"=$3', [
        A.companies[0],
        stale.member.id,
        A.ownerId,
      ]);
    }
  });

  await isolationCase('campaigns-and-notices', async () => {
    // E3: /api/notices (the person's session), the Centro de control campaigns and the signed opt-out link.
    const recipient = async (s, key) =>
      (
        await pool.query(
          'SELECT "portalSeenAt","portalDismissedAt" FROM "controlCampaignRecipients" WHERE "campaignId"=$1 AND "ownerId"=$2 AND "memberId"=$3',
          [s.campaign, s.ownerId, s.actors[key].member.id],
        )
      ).rows[0];
    // Positive control: A's recipients see A's notice (and reading marks it seen); nobody sees B's.
    assert.deepEqual(await portalNotices(database, A.actors.own1), [
      { id: A.campaign, text: `${A.marker} aviso`, kind: 'info' },
    ]);
    assert.ok((await recipient(A, 'own1')).portalSeenAt, 'A.own1 vio su aviso.');
    assert.deepEqual(
      (await portalNotices(database, A.actors.agent)).map(notice => notice.id),
      [A.campaign],
    );
    // The notice is per person: same company (manager1) or staff who were not addressed see nothing.
    for (const key of ['owner', 'admin', 'manager1', 'own2', 'noCompany'])
      assert.deepEqual(await portalNotices(database, A.actors[key]), [], `A.${key}`);
    // «Entendido» with B's campaign id from A changes nothing in B, and A's own notice stays.
    for (const key of ['own1', 'agent', 'admin']) await dismissPortalNotice(database, A.actors[key], B.campaign);
    assert.deepEqual(await recipient(B, 'own1'), { portalSeenAt: null, portalDismissedAt: null });
    assert.deepEqual(await recipient(B, 'agent'), { portalSeenAt: null, portalDismissedAt: null });
    assert.deepEqual(
      (await portalNotices(database, A.actors.own1)).map(notice => notice.id),
      [A.campaign],
    );
    // A corrupted recipient row (ownerId of A, campaign of B) stays invisible: the read joins c."ownerId"=r."ownerId".
    await pool.query(
      'INSERT INTO "controlCampaignRecipients"("campaignId","ownerId","memberId","createdAt") VALUES($1,$2,$3,$4)',
      [B.campaign, A.ownerId, A.actors.own2.member.id, now],
    );
    try {
      assert.deepEqual(await portalNotices(database, A.actors.own2), []);
    } finally {
      await pool.query('DELETE FROM "controlCampaignRecipients" WHERE "campaignId"=$1 AND "ownerId"=$2', [
        B.campaign,
        A.ownerId,
      ]);
    }

    // control/campaigns and control/campaigns/cancel act as the fixed control account; here, A's admin.
    const control = await controlMemberAccess(A.actors.admin.member.id);
    assert.equal(control.ownerId, A.ownerId);
    assert.deepEqual(
      (await listCampaigns(database, control)).map(campaign => campaign.id),
      [A.campaign],
    );
    await assert.rejects(cancelCampaign(database, control, B.campaign), deniedWith(404));
    const channels = { mail: true, portal: true, push: false };
    await assert.rejects(
      previewCampaign(database, control, {
        kind: 'info',
        audience: { type: 'company', companyId: B.companies[0] },
        channels,
      }),
      deniedWith(400),
    );
    const preview = await previewCampaign(database, control, { kind: 'service', audience: { type: 'all' }, channels });
    assert.equal(preview.audience, Object.keys(A.actors).length, 'Toda la gente de A, nadie de B.');
    assert.deepEqual(preview.companies.map(company => company.id).sort(), [...A.companies].sort());
    const previewText = JSON.stringify(preview);
    assert.ok(previewText.includes(A.marker) && !previewText.includes(B.marker));

    // communications/unsubscribe: the signed (ownerId, memberId) pair; one that mixes workspaces finds no one.
    for (const key of ['own1', 'admin'])
      assert.equal(await recordOptOut(database, A.ownerId, B.actors[key].member.id), false, `A + B.${key}`);
    assert.equal(await recordOptOut(database, B.ownerId, A.actors.own1.member.id), false);
    assert.equal(await recordOptOut(database, A.ownerId, A.actors.own2.member.id), true);
    const optOutSql = 'SELECT "ownerId","memberId" FROM "communicationOptOuts" WHERE "ownerId"=ANY($1::text[])';
    assert.deepEqual((await pool.query(optOutSql, [owners])).rows, [
      { ownerId: A.ownerId, memberId: A.actors.own2.member.id },
    ]);

    // Positive controls for the writes: A dismisses and cancels its own notice, so B's refusals were not empty.
    await dismissPortalNotice(database, A.actors.own1, A.campaign);
    assert.ok((await recipient(A, 'own1')).portalDismissedAt);
    assert.deepEqual(await portalNotices(database, A.actors.own1), []);
    assert.equal(await cancelCampaign(database, control, A.campaign), 'cancelled');
    assert.deepEqual(await portalNotices(database, A.actors.agent), []);
    assert.deepEqual(await fingerprint(B), untouchedB, 'Ningún intento desde A cambió comunicados de B.');
  });

  await isolationCase('control-invite', async () => {
    // E4: GET /api/control/companies and POST /api/control/accounts/invite act as the fixed control account of their
    // workspace (here, the admin of A, and the admin of B for the probe with a shared requestId). Nothing comes from
    // the body but a company id, an address and a requestId, so these are the three ways B could show through.
    const controlA = await controlMemberAccess(A.actors.admin.member.id);
    const controlB = await controlMemberAccess(B.actors.admin.member.id);
    const created = [];
    const invite = async (control, input) => {
      const result = await inviteFromControl(database, control, {
        requestId: randomUUID(),
        email: `invitar-${randomUUID()}@example.test`,
        name: 'QA invitar',
        companyId: (control === controlA ? A : B).companies[0],
        dryRun: false,
        ...input,
      });
      if (result.response.accountId && result.response.outcome === 'invited') created.push(result.response.accountId);
      return result;
    };
    const membersOf = async s =>
      (await pool.query('SELECT count(*)::int AS n FROM members WHERE "ownerId"=$1', [s.ownerId])).rows[0].n;
    try {
      // GET companies. Positive control: A's two companies, with A's marker. B's ids and marker never appear.
      const companiesA = await listControlCompanies(database, controlA);
      assert.deepEqual(companiesA.map(company => company.id).sort(), [...A.companies].sort());
      assert.ok(companiesA.every(company => company.active === true));
      const companiesText = JSON.stringify(companiesA);
      assert.ok(companiesText.includes(A.marker), 'Las empresas de A llevan su marcador.');
      assert.ok(!companiesText.includes(B.marker), 'Las empresas de A no llevan el marcador de B.');
      for (const id of B.companies) assert.ok(!companiesText.includes(id), 'Ni el id de una empresa de B.');
      assert.deepEqual(
        (await listControlCompanies(database, controlB)).map(company => company.id).sort(),
        [...B.companies].sort(),
        'B ve las suyas (la lista no queda vacía para nadie).',
      );

      // POST invite with B's company from A: company_not_found, in a dry run and for real, and nothing is written.
      const membersA = await membersOf(A);
      for (const dryRun of [true, false]) {
        const refused = await invite(controlA, { companyId: B.companies[0], dryRun });
        assert.deepEqual(refused.response, { ok: true, outcome: 'company_not_found', dryRun });
        assert.equal(refused.queued, false);
      }
      assert.equal(await membersOf(A), membersA, 'Con la empresa de B no se creó nadie en A.');
      assert.deepEqual(await fingerprint(B), untouchedB, 'Con la empresa de B no se creó nadie en B.');
      // Positive control: with A's own company the same call does invite, so the refusal above was not an empty one.
      const own = await invite(controlA, { companyId: A.companies[0] });
      assert.equal(own.response.outcome, 'invited');
      assert.equal(await membersOf(A), membersA + 1);

      // An address that exists only in B is a new address for A: the same answer as for one nobody has, in a dry run
      // and for real, whatever the person is in B (client, admin or agent).
      const fresh = await invite(controlA, { dryRun: true });
      assert.deepEqual(fresh.response, { ok: true, outcome: 'would_invite', dryRun: true });
      for (const key of ['own1', 'manager1', 'admin', 'agent', 'noCompany']) {
        const email = B.actors[key].member.email.toUpperCase();
        const dry = await invite(controlA, { email, dryRun: true });
        assert.deepEqual(dry.response, fresh.response, `B.${key}: lo mismo que una dirección nueva`);
      }
      const real = await invite(controlA, {
        email: ` ${B.actors.own1.member.email.toUpperCase()} `,
        companyId: A.companies[0],
      });
      assert.equal(real.response.outcome, 'invited');
      const inA = (
        await pool.query('SELECT "ownerId","organizationId","customerCompanyId",email FROM members WHERE id=$1', [
          real.response.accountId,
        ])
      ).rows[0];
      assert.deepEqual(inA, {
        ownerId: A.ownerId,
        organizationId: A.organizationId,
        customerCompanyId: A.companies[0],
        email: B.actors.own1.member.email,
      });
      assert.deepEqual(await fingerprint(B), untouchedB, 'La persona de B sigue igual y no ganó otra cuenta en B.');
      // Positive controls for the lookup by address: inside A the same lookup does find people, and says no more
      // than the contract (no account id for another company, no company name).
      const known = await invite(controlA, { email: A.actors.own1.member.email.toUpperCase(), dryRun: true });
      assert.deepEqual(
        [known.response.outcome, known.response.state, known.response.accountId],
        ['already_active', 'active', A.actors.own1.member.id],
      );
      const elsewhere = await invite(controlA, { email: A.actors.own2.member.email, companyId: A.companies[0] });
      assert.deepEqual(elsewhere.response, { ok: true, outcome: 'other_company', dryRun: false });
      assert.equal(
        (await pool.query('SELECT "customerCompanyId" FROM members WHERE id=$1', [A.actors.own2.member.id])).rows[0]
          .customerCompanyId,
        A.companies[1],
        'No la movió de empresa.',
      );

      // The same requestId from B and from A: each workspace keeps its own record, A is never answered with B's.
      const shared = randomUUID();
      const fromB = await invite(controlB, { requestId: shared, email: `compartida-b-${shared}@example.test` });
      assert.equal(fromB.response.outcome, 'invited');
      const fromA = await invite(controlA, { requestId: shared, email: `compartida-a-${shared}@example.test` });
      assert.equal(fromA.response.outcome, 'invited');
      assert.notEqual(fromA.response.accountId, fromB.response.accountId);
      assert.equal(fromA.queued, true, 'Para A es una solicitud nueva: envía su propio correo.');
      assert.equal(
        (await pool.query('SELECT "ownerId" FROM members WHERE id=$1', [fromA.response.accountId])).rows[0].ownerId,
        A.ownerId,
      );
      const replayA = await invite(controlA, { requestId: shared, email: `compartida-a-${shared}@example.test` });
      assert.deepEqual(replayA.response, fromA.response);
      assert.equal(replayA.queued, false);
    } finally {
      // B only gained the probe's account: gone again, so B's fingerprint is the original one. The audit rows stay
      // (append-only), like the export's.
      if (created.length) {
        await pool.query('DELETE FROM "mailOutbox" WHERE "recipientMemberId"=ANY($1::text[])', [created]);
        await pool.query('DELETE FROM invitations WHERE "memberId"=ANY($1::text[])', [created]);
        await pool.query('DELETE FROM members WHERE id=ANY($1::text[])', [created]);
      }
    }
    assert.deepEqual(await fingerprint(B), untouchedB, 'Ningún intento desde A cambió datos de B.');
  });

  await isolationCase('canary-reads', async () => {
    // F0b canary: every lib read behind the covered routes, plus the aggregates without an id (overview, metrics,
    // reports, search, counts, export, alerts), runs as each actor of A. B carries its marker and ids in rows the base
    // seed lacks; no serialized result may contain them. Ticket, message and article ids are serial integers, left out
    // of `forbidden` because their digits appear in unrelated text: B's rows still carry B.marker in subject or body.
    const staff = ['owner', 'admin', 'agent'];
    const clients = ['own1', 'manager1'];
    const everyone = [...staff, ...clients];
    const admins = ['owner', 'admin'];
    const notAdmins = ['agent', ...clients];
    const removeCanary = async () => {
      for (const table of CANARY_TABLES)
        await pool.query(`DELETE FROM "${table}" WHERE "ownerId"=ANY($1::text[])`, [owners]);
      // F6: B's reply on a ticket of A (messages is not in CANARY_TABLES: the base seed owns the other rows).
      if (B.canary?.crossReply)
        await pool.query('DELETE FROM messages WHERE id=$1 AND "ownerId"=$2', [B.canary.crossReply, B.ownerId]);
      if (B.cross) await pool.query('DELETE FROM tickets WHERE id=$1 AND "ownerId"=$2', [B.cross, B.ownerId]);
      // F2: own1's ticket back to the columns of the base seed (the defaults of 0024).
      for (const s of [A, B])
        await pool.query(
          `UPDATE tickets SET "prioritySource"='default',"requesterTier"=NULL,"requesterJobTitle"=NULL,"requesterAreaId"=NULL,"requesterAreaName"=NULL
            WHERE id=$1 AND "ownerId"=$2`,
          [s.tickets.own1, s.ownerId],
        );
      for (const row of A.shapedFrom ?? [])
        await pool.query(
          'UPDATE tickets SET department=$1,status=$2,"assigneeMemberId"=$3,assignee=$4,"dueAt"=$5,priority=$6 WHERE id=$7 AND "ownerId"=$8',
          [row.department, row.status, row.assigneeMemberId, row.assignee, row.dueAt, row.priority, row.id, A.ownerId],
        );
    };
    const month = shiftMetricsDate(`${metricsDate(new Date()).slice(0, 7)}-01`, -1).slice(0, 7);
    const monthly = s => ({ operationId: randomUUID(), companyId: s.companies[0], month, includeTests: true });
    const hours = offset => new Date(Date.parse(now) + offset * 3600000).toISOString();
    // Alerts planted now, after A's alerts were activated (getTicketFeed in ticket-search-and-counts): they count as unread.
    const planted = new Date().toISOString();
    /**
     * A's tickets take the states the aggregates count (removeCanary restores them): manager1 in progress for A's agent
     * and due in two days, own2 resolved in a second department carrying A's marker, with a measured resolution that met
     * its deadline and a survey scored 5, held by the agent that solved it. own1 stays open, unassigned and overdue;
     * noCompany stays open and overdue, held by the owner.
     * «Prioridad alta» (Dashboard 1): own1 urgent, manager1 and noCompany high, all three open; own2 urgent but resolved,
     * so «active» matters. Each actor sees a different number: staff 3, the agent's own 1, manager1 2, own1 1.
     */
    const shapeA = async () => {
      A.shapedFrom = (
        await pool.query(
          'SELECT id,department,status,"assigneeMemberId",assignee,"dueAt",priority FROM tickets WHERE "ownerId"=$1 ORDER BY id',
          [A.ownerId],
        )
      ).rows;
      const agent = A.actors.agent.member;
      const assign = 'UPDATE tickets SET "assigneeMemberId"=$1,assignee=$2,"dueAt"=$3 WHERE id=$4 AND "ownerId"=$5';
      await pool.query(assign, [agent.id, agent.name, hours(48), A.tickets.manager1, A.ownerId]);
      await pool.query('UPDATE tickets SET status=\'resolved\',department=$1 WHERE id=$2 AND "ownerId"=$3', [
        `${A.marker} depto`,
        A.tickets.own2,
        A.ownerId,
      ]);
      const prioritize = 'UPDATE tickets SET priority=$1 WHERE id=$2 AND "ownerId"=$3';
      await pool.query(prioritize, ['urgent', A.tickets.own1, A.ownerId]);
      await pool.query(prioritize, ['high', A.tickets.manager1, A.ownerId]);
      await pool.query(prioritize, ['high', A.tickets.noCompany, A.ownerId]);
      await pool.query(prioritize, ['urgent', A.tickets.own2, A.ownerId]);
      // «Mis tickets» with a positive case for every counter (r2, m-2): own2, solved, held by the agent that solved
      // it; noCompany, open, overdue and high, held by the owner. Resolved and overdue fall on different actors.
      const owner = A.actors.owner.member;
      const assignOnly = 'UPDATE tickets SET "assigneeMemberId"=$1,assignee=$2 WHERE id=$3 AND "ownerId"=$4';
      await pool.query(assignOnly, [agent.id, agent.name, A.tickets.own2, A.ownerId]);
      await pool.query(assignOnly, [owner.id, owner.name, A.tickets.noCompany, A.ownerId]);
    };
    /** A measured resolution of own2 and its answered survey. */
    const resolveOwn2 = async (s, { actor, company, dueAt, score }) => {
      const outcome = randomUUID(),
        survey = randomUUID();
      // F2: both solved with a lower priority than they were created with («Prioridad bajada»): A's high → normal is
      // the positive control; B's urgent → low, attributed to A's agent and company, would add one to A if it leaked.
      const [initialPriority, finalPriority] = s === B ? ['urgent', 'low'] : ['high', 'normal'];
      await pool.query(
        'INSERT INTO "ticketSlaOutcomes"(id,"ownerId","ticketId","actorMemberId","startedAt","dueAt","resolvedAt","customerCompanyId","policySnapshot","initialPriority","finalPriority") VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULL,$9,$10)',
        [outcome, s.ownerId, s.tickets.own2, actor, hours(-2), dueAt, now, company, initialPriority, finalPriority],
      );
      await pool.query(
        'INSERT INTO "ticketSatisfaction"(id,"ownerId","ticketId","resolutionKey","resolvedAt","requesterMemberId","resolverMemberId","customerCompanyId",score,comment,"submittedAt","createdAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$5,$5)',
        [
          survey,
          s.ownerId,
          s.tickets.own2,
          outcome,
          now,
          s.actors.own2.member.id,
          s.actors.agent.member.id,
          s.companies[1],
          score,
          `${s.marker} encuesta`,
        ],
      );
      return { outcome, survey };
    };
    /**
     * Rows of B that point at ids of A (a corrupted cross reference, like the ones in assignment-rules-and-availability
     * and campaigns-and-notices). Most aggregates also filter by A's company, assignee, requester or recipient, so a
     * missing "ownerId" only shows up with a row of B that matches those too: an open, overdue ticket of B requested by
     * A.own1, in A's first company and assigned to A's agent; a breached resolution of B attributed to A's agent and
     * company; a monthly report of B filed under A's company; and an alert of B addressed to A's agent.
     */
    const crossB = async () => {
      const agent = A.actors.agent.member,
        requester = A.actors.own1.member;
      B.cross = (
        await pool.query(
          'INSERT INTO tickets("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,status,priority,"assigneeMemberId",assignee,"createdAt","updatedAt","dueAt") VALUES($1,$2,$3,\'QA aislamiento\',$4,$5,$6,$7,\'open\',\'urgent\',$8,$9,$10,$10,$10) RETURNING id',
          [
            B.ownerId,
            randomUUID(),
            `${B.marker} ticket cruzado`,
            requester.email,
            requester.id,
            A.companies[0],
            `${B.marker} depto`,
            agent.id,
            agent.name,
            now,
          ],
        )
      ).rows[0].id;
      B.resolved = await resolveOwn2(B, { actor: agent.id, company: A.companies[0], dueAt: hours(-1), score: 1 });
      B.canary.crossReport = randomUUID();
      await pool.query(
        'INSERT INTO "companyMonthlyReports"(id,"ownerId","companyId",month,"payloadJson","payloadHash","createdByMemberId","createdAt") VALUES($1,$2,$3,$4,$5,\'qa-canary\',$6,$7)',
        [
          B.canary.crossReport,
          B.ownerId,
          A.companies[0],
          month,
          JSON.stringify({ note: `${B.marker} informe cruzado` }),
          B.actors.admin.member.id,
          now,
        ],
      );
      B.canary.crossMail = randomUUID();
      await pool.query(
        'INSERT INTO "mailOutbox"(id,"ownerId","eventKey",event,"recipientMemberId","ticketId",status,"createdAt","updatedAt") VALUES($1,$2,$3,\'ticket_created\',$4,$5,\'accepted\',$6,$6)',
        [B.canary.crossMail, B.ownerId, `qa-canary:${B.marker}:cross`, agent.id, B.cross, planted],
      );
      // F6 «días con actividad»: a reply and a status change of B on A's ticket own1, by A's agent, 26 hours before
      // (always another Santiago day, inside the months the canary reads). A's agent would count a second day, and one
      // more public reply, if either read lost its "ownerId".
      const before = hours(-26);
      B.canary.crossReply = (
        await pool.query(insertMessage, [
          B.ownerId,
          A.tickets.own1,
          agent.id,
          'agent',
          `${B.marker} respuesta cruzada`,
          'reply',
          before,
        ])
      ).rows[0].id;
      B.canary.crossStatus = randomUUID();
      await pool.query(insertStatusEvent, [
        B.canary.crossStatus,
        B.ownerId,
        A.tickets.own1,
        agent.id,
        `${B.marker} estado cruzado`,
        before,
      ]);
    };
    const plant = async s => {
      const ticket = s.tickets.own1,
        agent = s.actors.agent.member.id;
      s.canary = {
        reply: randomUUID(),
        task: randomUUID(),
        event: randomUUID(),
        relation: randomUUID(),
        tag: randomUUID(),
        requestType: randomUUID(),
        mails: everyone.map(() => randomUUID()),
      };
      // The functions these reads need are on (the routes check them; some lib reads check them too). The same
      // features in A and B, so each has its own version: getEvolutionFeatures compares A's by exact value.
      await pool.query(
        'INSERT INTO "evolutionFeatures"("ownerId","featuresJson",version,"updatedAt") VALUES($1,$2,$3,$4)',
        [
          s.ownerId,
          JSON.stringify({
            collaboration: true,
            organization: true,
            serviceContext: true,
            automation: true,
            knowledge: true,
          }),
          s === B ? 2 : 1,
          now,
        ],
      );
      await pool.query(
        'INSERT INTO "savedReplies"(id,"ownerId",title,category,body,"createdAt","updatedAt") VALUES($1,$2,$3,\'QA\',$4,$5,$5)',
        [s.canary.reply, s.ownerId, `${s.marker} respuesta`, `${s.marker} texto guardado`, now],
      );
      await pool.query(
        'INSERT INTO "ticketTasks"(id,"ownerId","ticketId","createdByMemberId","operationId","requestHash",title,"assigneeMemberId","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,\'qa-canary\',$6,$4,$7,$7)',
        [s.canary.task, s.ownerId, ticket, agent, randomUUID(), `${s.marker} tarea`, now],
      );
      await pool.query(
        'INSERT INTO "ticketEvents"(id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt") VALUES($1,$2,$3,$4,$5,\'organization\',NULL,$6,$7)',
        [s.canary.event, s.ownerId, ticket, agent, `${s.marker} evento`, `${s.marker} cambio`, now],
      );
      // F2 (0024): own1's ticket with the source of its priority and the snapshot of its requester (category, job
      // title and area of own1), with the marker and the area id of each workspace. removeCanary puts the defaults back.
      await pool.query(
        `UPDATE tickets SET "prioritySource"='tier',"requesterTier"='high',"requesterJobTitle"=$1,"requesterAreaId"=$2,"requesterAreaName"=$3
          WHERE id=$4 AND "ownerId"=$5`,
        [`${s.marker} cargo`, s.area, `${s.marker} área`, ticket, s.ownerId],
      );
      await pool.query(
        'INSERT INTO "ticketRelations"(id,"ownerId","sourceTicketId","targetTicketId",kind,"createdByMemberId","operationId","requestHash","createdAt","updatedAt") VALUES($1,$2,$3,$4,\'related\',$5,$6,\'qa-canary\',$7,$7)',
        [s.canary.relation, s.ownerId, ticket, s.tickets.manager1, agent, randomUUID(), now],
      );
      for (const [id, kind, label] of [
        [s.canary.tag, 'tag', 'etiqueta'],
        [s.canary.requestType, 'requestType', 'tipo'],
      ])
        await pool.query(
          'INSERT INTO "workOrganizationCatalog"(id,"ownerId",kind,name,"definitionJson","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$6)',
          [id, s.ownerId, kind, `${s.marker} ${label}`, JSON.stringify({ name: `${s.marker} ${label}` }), now],
        );
      await pool.query(
        'INSERT INTO "ticketOrganization"("ticketId","ownerId","metadataJson","tagIdsJson","waitReason","updatedAt") VALUES($1,$2,$3,$4,$5,$6)',
        [
          ticket,
          s.ownerId,
          JSON.stringify({
            requestType: { id: s.canary.requestType, name: `${s.marker} tipo`, version: 0 },
            form: null,
            values: {},
          }),
          JSON.stringify([s.canary.tag]),
          `${s.marker} espera`,
          now,
        ],
      );
      // One alert per person of the case, on the ticket all of them can open.
      for (const [index, key] of everyone.entries())
        await pool.query(
          'INSERT INTO "mailOutbox"(id,"ownerId","eventKey",event,"recipientMemberId","ticketId",status,"createdAt","updatedAt") VALUES($1,$2,$3,\'ticket_created\',$4,$5,\'accepted\',$6,$6)',
          [s.canary.mails[index], s.ownerId, `qa-canary:${s.marker}:${key}`, s.actors[key].member.id, ticket, planted],
        );
      await pool.query(
        'INSERT INTO "ticketFollowers"("ownerId","ticketId","memberId","createdAt") VALUES($1,$2,$3,$4)',
        [s.ownerId, ticket, agent, now],
      );
      await pool.query(
        'INSERT INTO "ticketAssetLinks"("ticketId","assetId","ownerId","createdAt","createdBy") VALUES($1,$2,$3,$4,$5)',
        [ticket, s.asset, s.ownerId, now, agent],
      );
      await pool.query(
        'INSERT INTO "ticketFulfillment"("ticketId","ownerId",stage,"delayNote","createdAt","updatedAt") VALUES($1,$2,\'requested\',$3,$4,$4)',
        [ticket, s.ownerId, `${s.marker} entrega`, now],
      );
    };
    // I-5 (revisión F0b r1): the configuration, automation and request reads had no row of B to leak.
    const OWN_PUSH = 'https://push.example.test/qa-canary-own',
      CROSS_PUSH = 'https://push.example.test/qa-canary-cross';
    const policy = createLegacyServicePolicySnapshot(DEFAULT_SETTINGS.slaHours);
    const insertVersion =
      'INSERT INTO "automationRuleVersions"(id,"ownerId","ruleId",version,"snapshotJson","changedByMemberId","createdAt") VALUES($1,$2,$3,$4,$5,$6,$7)';
    const insertPolicy =
      'INSERT INTO "servicePolicies"(id,"ownerId","scopeKey","customerCompanyId","calendarJson","slaHoursJson",version,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)';
    const insertRequest =
      'INSERT INTO "accessRequests"(id,"ownerId","organizationId",source,"externalId",name,"companyName",status,"createdAt","updatedAt") VALUES($1,$2,$3,\'form\',$4,$5,$6,\'pending\',$7,$7)';
    const insertPush =
      'INSERT INTO "pushSubscriptions"(id,"ownerId","memberId",endpoint,p256dh,auth,active,"createdAt","updatedAt") VALUES($1,$2,$3,$4,\'qa-canary\',\'qa-canary\',true,$5,$5)';
    const insertReminder =
      'INSERT INTO "serviceContextReminders"(id,"ownerId","companyId","recipientMemberId","entityKind","entityId","entityName","dateValue",stage,"activationAt","createdAt") VALUES($1,$2,$3,$4,\'asset\',$5,$6,$7,7,$8,$8)';
    /**
     * One row per workspace in each table the base seed leaves empty, with the workspace's marker or a value only it
     * has (version 7 in B, 3 in A). Called for B BEFORE A: a one-row read by the "ownerId" primary key that lost its
     * filter takes the first row of the table, which is then B's (or a third workspace's, never A's in a disposable
     * database), and the positive control on A's marker or value fails.
     */
    const seedConfig = async s => {
      const admin = s.actors.admin.member.id,
        agent = s.actors.agent.member.id,
        mark = s === B ? 7 : 3;
      Object.assign(s.canary, {
        automationRule: randomUUID(),
        ruleVersion: randomUUID(),
        template: randomUUID(),
        automationEvent: randomUUID(),
        execution: randomUUID(),
        policy: randomUUID(),
        request: randomUUID(),
        push: everyone.map(() => randomUUID()),
        reminders: staff.map(() => randomUUID()),
      });
      await pool.query('INSERT INTO "settings"("ownerId",data) VALUES($1,$2)', [
        s.ownerId,
        JSON.stringify({ brandName: `${s.marker} marca` }),
      ]);
      await pool.query(
        'INSERT INTO "automationSettings"("ownerId",enabled,"activatedAt",version,"updatedAt") VALUES($1,false,NULL,$2,$3)',
        [s.ownerId, mark, now],
      );
      await pool.query(
        'INSERT INTO "automationJobHealth"("ownerId","lastErrorCode","processedEvents","updatedAt") VALUES($1,$2,$3,$4)',
        [s.ownerId, `${s.marker} automatización`, mark, now],
      );
      // Disabled: no event of the case may trigger it. Its conditions take the schema defaults.
      await pool.query(
        'INSERT INTO "automationRules"(id,"ownerId",name,"conditionsJson","actionsJson","referencesHash",enabled,position,version,archived,"enabledAt","updatedByMemberId","createdAt","updatedAt") VALUES($1,$2,$3,\'{}\',$4,\'qa-canary\',false,0,1,false,NULL,$5,$6,$6)',
        [
          s.canary.automationRule,
          s.ownerId,
          `${s.marker} regla`,
          JSON.stringify({ department: `${s.marker} depto` }),
          admin,
          now,
        ],
      );
      await pool.query(insertVersion, [
        s.canary.ruleVersion,
        s.ownerId,
        s.canary.automationRule,
        1,
        JSON.stringify({ name: `${s.marker} regla v1` }),
        admin,
        now,
      ]);
      await pool.query(
        'INSERT INTO "taskTemplates"(id,"ownerId",name,"itemsJson",version,archived,"updatedByMemberId","createdAt","updatedAt") VALUES($1,$2,$3,$4,1,false,$5,$6,$6)',
        [
          s.canary.template,
          s.ownerId,
          `${s.marker} plantilla`,
          JSON.stringify([{ title: `${s.marker} paso` }]),
          admin,
          now,
        ],
      );
      // Already processed ('done'): nothing picks it up.
      await pool.query(
        'INSERT INTO "automationEvents"(id,"ownerId","ticketId","operationKey","eventKind","actorMemberId","requestHash","activationVersion",status,"nextAttemptAt","createdAt","updatedAt") VALUES($1,$2,$3,$4,\'ticket_created\',$5,\'qa-canary\',1,\'done\',$6,$6,$6)',
        [s.canary.automationEvent, s.ownerId, s.tickets.own1, `qa-canary:${s.marker}`, agent, now],
      );
      await pool.query(
        'INSERT INTO "automationExecutions"(id,"ownerId","eventId","ticketId","ruleId","ruleKey","ruleVersion","ruleName",status,"summaryJson","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,\'qa-canary\',1,$6,\'applied\',$7,$8,$8)',
        [
          s.canary.execution,
          s.ownerId,
          s.canary.automationEvent,
          s.tickets.own1,
          s.canary.automationRule,
          `${s.marker} regla`,
          JSON.stringify({ note: `${s.marker} resumen` }),
          now,
        ],
      );
      await pool.query(insertPolicy, [
        s.canary.policy,
        s.ownerId,
        'default',
        null,
        JSON.stringify(policy.calendar),
        JSON.stringify(policy.slaHours),
        mark,
        now,
      ]);
      // Disabled; each workspace has its own minutes, version and recipient (its admin).
      await pool.query(
        'INSERT INTO "escalationSettings"("ownerId",enabled,"unansweredMinutes","overdueMinutes","recipientMemberIdsJson","activatedAt",version,"updatedAt") VALUES($1,false,$2,$3,$4,NULL,$5,$6)',
        [s.ownerId, 60 * mark, 10 * mark, JSON.stringify([admin]), mark, now],
      );
      await pool.query(insertRequest, [
        s.canary.request,
        s.ownerId,
        s.organizationId,
        randomUUID(),
        `${s.marker} solicitud`,
        `${s.marker} empresa solicitada`,
        now,
      ]);
      // readLogo returns the stored text as is; no read of the case decodes it (the brand is not corporate).
      await pool.query(
        'INSERT INTO "workspaceLogos"("ownerId",data,bytes,width,height,hash,"createdAt","updatedAt") VALUES($1,$2,1,1,1,$3,$4,$4)',
        [s.ownerId, `${s.marker} logo`, `qa-canary-${s.label}`, now],
      );
      for (const [index, key] of everyone.entries())
        await pool.query(insertPush, [s.canary.push[index], s.ownerId, s.actors[key].member.id, OWN_PUSH, now]);
      for (const [index, key] of staff.entries())
        await pool.query(insertReminder, [
          s.canary.reminders[index],
          s.ownerId,
          s.companies[0],
          s.actors[key].member.id,
          s.asset,
          `${s.marker} recordatorio`,
          now.slice(0, 10),
          now,
        ]);
      await pool.query('INSERT INTO "serviceContextJobHealth"("ownerId","lastErrorCode") VALUES($1,$2)', [
        s.ownerId,
        `${s.marker} recordatorios de servicio`,
      ]);
      // I-7: getServiceReminderConfig's main query. Disabled (no job picks it up); B's version is 7 and A's a random
      // one (m-10), so a row of B or of a third workspace taken by an unfiltered read differs from A's exact value.
      await pool.query(
        'INSERT INTO "serviceContextNotificationSettings"("ownerId",enabled,"activatedAt",version,"updatedAt") VALUES($1,false,NULL,$2,$3)',
        [s.ownerId, s === B ? 7 : 1000 + Math.floor(Math.random() * 1_000_000), now],
      );
      await pool.query('INSERT INTO "notificationJobHealth"("ownerId","lastErrorCode") VALUES($1,$2)', [
        s.ownerId,
        `${s.marker} recordatorios`,
      ]);
    };
    /**
     * Rows of B that point at ids of A, for the reads with a second filter that would hide a leak on its own: a version
     * of A's rule, a policy for A's first company, a request filed under A's organization, push subscriptions and
     * service reminders of A's people. Each carries B's marker or a forbidden id of B.
     */
    const crossConfig = async () => {
      B.canary.crossVersion = randomUUID();
      await pool.query(insertVersion, [
        B.canary.crossVersion,
        B.ownerId,
        A.canary.automationRule,
        2,
        JSON.stringify({ name: `${B.marker} versión cruzada` }),
        B.actors.admin.member.id,
        now,
      ]);
      B.canary.crossPolicy = randomUUID();
      await pool.query(insertPolicy, [
        B.canary.crossPolicy,
        B.ownerId,
        A.companies[0],
        A.companies[0],
        JSON.stringify(policy.calendar),
        JSON.stringify(policy.slaHours),
        1,
        now,
      ]);
      B.canary.crossRequest = randomUUID();
      await pool.query(insertRequest, [
        B.canary.crossRequest,
        B.ownerId,
        A.organizationId,
        randomUUID(),
        `${B.marker} solicitud cruzada`,
        `${B.marker} empresa cruzada`,
        now,
      ]);
      B.canary.crossPush = everyone.map(() => randomUUID());
      for (const [index, key] of everyone.entries())
        await pool.query(insertPush, [B.canary.crossPush[index], B.ownerId, A.actors[key].member.id, CROSS_PUSH, now]);
      B.canary.crossReminders = staff.map(() => randomUUID());
      for (const [index, key] of staff.entries())
        await pool.query(insertReminder, [
          B.canary.crossReminders[index],
          B.ownerId,
          B.companies[0],
          A.actors[key].member.id,
          B.asset,
          `${B.marker} recordatorio cruzado`,
          now.slice(0, 10),
          now,
        ]);
    };
    try {
      await plant(B);
      await plant(A);
      await seedConfig(B);
      await seedConfig(A);
      await shapeA();
      A.resolved = await resolveOwn2(A, {
        actor: A.actors.agent.member.id,
        company: A.companies[1],
        dueAt: hours(1),
        score: 5,
      });
      await crossB();
      // F6: a status change of A's owner, so «días con actividad» also reads ticketEvents in A (positive control).
      await pool.query(insertStatusEvent, [
        randomUUID(),
        A.ownerId,
        A.tickets.noCompany,
        A.actors.owner.member.id,
        `${A.marker} estado`,
        now,
      ]);
      await crossConfig();
      A.report = await createMonthlyReport(A.actors.admin, monthly(A));
      B.report = await createMonthlyReport(B.actors.admin, monthly(B));
      const forbidden = [
        B.marker,
        B.ownerId,
        B.organizationId,
        ...B.companies,
        ...Object.values(B.actors).flatMap(actor => [actor.member.id, actor.userId]),
        B.asset,
        B.view,
        B.rule,
        // F1: B's areas (their names carry B's marker, and so does the job title of B's own1).
        B.area,
        B.archivedArea,
        B.campaign,
        B.attachments.own1,
        B.report.id,
        B.canary.reply,
        B.canary.task,
        B.canary.event,
        B.canary.relation,
        B.canary.tag,
        B.canary.requestType,
        ...B.canary.mails,
        B.canary.crossReport,
        B.canary.crossMail,
        B.canary.crossStatus,
        B.resolved.outcome,
        B.resolved.survey,
        B.canary.automationRule,
        B.canary.ruleVersion,
        B.canary.template,
        B.canary.automationEvent,
        B.canary.execution,
        B.canary.policy,
        B.canary.request,
        ...B.canary.push,
        ...B.canary.reminders,
        B.canary.crossVersion,
        B.canary.crossPolicy,
        B.canary.crossRequest,
        ...B.canary.crossPush,
        ...B.canary.crossReminders,
        // I-7: the decoy workspace that precedes A's rows in the one-row tables.
        DECOY.marker,
        DECOY.ownerId,
        DECOY.organizationId,
      ];
      const ran = [];
      /**
       * Runs `read` as each actor in `keys`: nothing of B, and A's marker for those in `sees` (positive control). With
       * `exact`, the read's value (counts, sums, ids, departments) must also equal `exact.expected(actor)`, computed
       * BEFORE the read with SQL of its own filtered by A's "ownerId" and the actor's reach (canAccessTicket), never by
       * the lib function under test: an aggregate inflated by B fails even when it carries no text of B.
       */
      const canary = async (name, keys, read, { sees = [], refused = [], status = 403, exact } = {}) => {
        for (const key of keys) {
          const expected = exact ? await exact.expected(A.actors[key]) : undefined;
          const result = await read(A.actors[key]);
          const text = JSON.stringify(result ?? null);
          for (const value of forbidden) assert.ok(!text.includes(value), `${name} como A.${key} devuelve ${value}`);
          // F1: the category of a user never reaches a client, at any depth of any answer; nor an agent (m-5): it is
          // the administration's.
          if (clients.includes(key) || key === 'agent')
            assert.ok(!hasKeyDeep(result, 'userTier'), `${name} como A.${key} devuelve la categoría (userTier)`);
          // F2: nor its snapshot on a ticket (requesterTier); and a client never the source of the priority nor the
          // requester's job title and area, the team's (lib/server.ts ticketKeysFor).
          if (clients.includes(key) || key === 'agent')
            assert.ok(!hasKeyDeep(result, 'requesterTier'), `${name} como A.${key} devuelve requesterTier`);
          if (clients.includes(key))
            for (const field of ['prioritySource', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'])
              assert.ok(!hasKeyDeep(result, field), `${name} como A.${key} devuelve ${field}`);
          if (sees.includes(key)) assert.ok(text.includes(A.marker), `${name} como A.${key} no devuelve lo de A`);
          if (exact)
            assert.deepEqual(
              exact.actual(result, A.actors[key]),
              expected,
              `${name} como A.${key}: el valor no es el calculado solo con datos de A`,
            );
        }
        for (const key of refused) await assert.rejects(read(A.actors[key]), deniedWith(status), `${name} → A.${key}`);
        ran.push(name);
      };

      // Expected values, from SQL filtered by A's "ownerId" and, for tickets, the actor's reach in TypeScript.
      const rowsOf = async (sql, values = [A.ownerId]) => (await pool.query(sql, values)).rows;
      const FINISHED = ['resolved', 'closed'];
      const active = rows => rows.filter(row => !FINISHED.includes(row.status));
      const byKey = key => (left, right) => (left[key] < right[key] ? -1 : left[key] > right[key] ? 1 : 0);
      const pick = (row, fields) => Object.fromEntries(fields.map(field => [field, row[field]]));
      const idsOf = async (sql, values) => (await rowsOf(sql, values)).map(row => row.id).sort();
      const visibleTickets = async actor => {
        const rows = await rowsOf(
          'SELECT id,"ownerId","requesterMemberId","requesterEmail","customerCompanyId",department,status,priority,"assigneeMemberId","dueAt","categorySource","prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName" FROM tickets WHERE "ownerId"=$1 ORDER BY id',
        );
        return rows.filter(row => canAccessTicket(actor, row));
      };
      // F2: the priority source and the requester snapshot by role — owner and admin all five, the agent all but the
      // category (requesterTier), a client none. Written here from the decision, never read from lib/server.ts.
      const PRIORITY_KEYS = [
        'prioritySource',
        'requesterTier',
        'requesterJobTitle',
        'requesterAreaId',
        'requesterAreaName',
      ];
      const priorityKeysFor = actor =>
        actor.role === 'client'
          ? []
          : PRIORITY_KEYS.filter(field => actor.role !== 'agent' || field !== 'requesterTier');
      /** F2 r2 (m-1): the expected F2 values of each ticket of `rows`, by id, for the actor's role (from SQL). */
      const priorityFieldsOf = (actor, rows) =>
        Object.fromEntries(rows.map(row => [row.id, pick(row, priorityKeysFor(actor))]));
      /** The F2 values a read answered for each of its tickets, by id: only the keys it carries. */
      const priorityFieldsIn = tickets =>
        Object.fromEntries(
          tickets.map(ticket => [
            ticket.id,
            Object.fromEntries(
              PRIORITY_KEYS.filter(field => Object.hasOwn(ticket, field)).map(field => [field, ticket[field]]),
            ),
          ]),
        );
      const rowsWithIds = (rows, wanted) => rows.filter(row => wanted.includes(row.id));
      // «Prioridad alta»: the CURRENT priority, high or urgent, of a ticket still open (Dashboard 1).
      const elevatedOf = rows => active(rows).filter(row => ['high', 'urgent'].includes(row.priority));
      /** «Mis tickets»: the visible tickets assigned to the actor. */
      const mineOf = (actor, rows) => rows.filter(row => row.assigneeMemberId === actor.member.id);
      const ticketCountsOf = (actor, rows, at = new Date().toISOString()) => {
        const mine = mineOf(actor, rows);
        return {
          all: rows.length,
          active: active(rows).length,
          unassigned: active(rows).filter(row => !row.assigneeMemberId).length,
          inProgress: active(rows).filter(row => row.assigneeMemberId).length,
          resolved: rows.filter(row => row.status === 'resolved').length,
          closed: rows.filter(row => row.status === 'closed').length,
          mine: mine.length,
          overdue: active(rows).filter(row => row.dueAt < at).length,
          elevated: elevatedOf(rows).length,
          mineInProgress: active(mine).length,
          mineResolved: mine.filter(row => row.status === 'resolved').length,
          mineOverdue: active(mine).filter(row => row.dueAt < at).length,
          mineElevated: elevatedOf(mine).length,
        };
      };
      /** The Resumen's «Prioridad alta» list: nearest deadline first (no deadline last), then id; at most five. */
      const byDeadline = (left, right) => {
        if (left.dueAt === right.dueAt) return left.id - right.id;
        if (left.dueAt === null) return 1;
        if (right.dueAt === null) return -1;
        return left.dueAt < right.dueAt ? -1 : 1;
      };
      const elevatedListOf = rows => {
        const ordered = elevatedOf(rows).sort(byDeadline);
        return ordered.slice(0, 5).map(row => row.id);
      };
      /** Both «Prioridad alta» lists of the Resumen: the whole workspace and «Mis tickets» (assigned to the actor). */
      const elevatedListsOf = (actor, rows) => ({
        all: elevatedListOf(rows),
        mine: elevatedListOf(mineOf(actor, rows)),
      });
      const tally = (rows, department) => rows.filter(row => row.department === department).length;
      const departmentsOf = rows => {
        const names = [...new Set(rows.map(row => row.department))].sort();
        return names.map(department => ({ department, total: tally(rows, department) }));
      };
      const ALERT_EVENTS = [
        'ticket_created',
        'agent_replied',
        'client_replied',
        'reminder',
        'escalation',
        'satisfaction_requested',
        'member_mentioned',
        'ticket_followed_update',
        'ticket_assigned',
      ];
      const alertsOf = async actor => {
        // Only ticket_created alerts are planted for A; any other alert event of A would make this expectation partial.
        const other = await rowsOf(
          'SELECT count(*)::int AS n FROM "mailOutbox" WHERE "ownerId"=$1 AND event=ANY($2::text[]) AND event<>\'ticket_created\'',
          [A.ownerId, ALERT_EVENTS],
        );
        assert.equal(other[0].n, 0, 'El canario espera solo alertas ticket_created en A.');
        const [setting] = await rowsOf('SELECT "alertsActivatedAt" FROM "notificationSettings" WHERE "ownerId"=$1');
        // A missing setting is created by the read itself, after these alerts: they are then historical (not unread).
        const since = setting ? new Date(setting.alertsActivatedAt).getTime() : Infinity;
        const rows = (
          await rowsOf(
            `SELECT o.id,o."createdAt",o."readAt",t."ownerId",t."requesterMemberId",t."customerCompanyId"
             FROM "mailOutbox" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId"
             WHERE o."ownerId"=$1 AND o."recipientMemberId"=$2 AND o.event='ticket_created'`,
            [A.ownerId, actor.member.id],
          )
        ).filter(row => canAccessTicket(actor, row));
        const unread = rows.filter(row => !row.readAt && new Date(row.createdAt).getTime() >= since);
        return { ids: rows.map(row => row.id).sort(), unreadCount: unread.length };
      };
      const alertsActual = page => ({ ids: page.items.map(item => item.id).sort(), unreadCount: page.unreadCount });
      /** The company report's counters, for A's tickets of one company only. */
      const companySummaryOf = async (companyId, range, at = new Date().toISOString()) => {
        const [row] = await rowsOf(
          `SELECT count(*) FILTER (WHERE t."createdAt"::timestamptz>=$3::timestamptz AND t."createdAt"::timestamptz<$4::timestamptz)::int AS created,
              count(*) FILTER (WHERE t.status NOT IN ('resolved','closed') AND t."assigneeMemberId" IS NULL)::int AS "currentUnassigned",
              count(*) FILTER (WHERE t.status NOT IN ('resolved','closed') AND t."assigneeMemberId" IS NOT NULL)::int AS "currentInProgress",
              count(*) FILTER (WHERE t.status NOT IN ('resolved','closed') AND t."dueAt"::timestamptz<$5::timestamptz)::int AS "currentOverdue",
              count(*) FILTER (WHERE t.status='resolved' AND NOT EXISTS (SELECT 1 FROM "ticketSlaOutcomes" o WHERE o."ownerId"=$1 AND o."ticketId"=t.id))::int AS "unknownResolved",
              (SELECT count(*)::int FROM "ticketSlaOutcomes" o WHERE o."ownerId"=$1 AND o."customerCompanyId"=$2
                AND o."resolvedAt"::timestamptz>=$3::timestamptz AND o."resolvedAt"::timestamptz<$4::timestamptz) AS resolutions,
              (SELECT count(*)::int FROM messages m JOIN tickets r ON r.id=m."ticketId" AND r."ownerId"=m."ownerId"
                WHERE m."ownerId"=$1 AND r."customerCompanyId"=$2 AND m.kind='reply' AND m."authorRole" IN ('owner','admin','agent')
                AND m."createdAt"::timestamptz>=$3::timestamptz AND m."createdAt"::timestamptz<$4::timestamptz) AS "publicReplies"
             FROM tickets t WHERE t."ownerId"=$1 AND t."customerCompanyId"=$2`,
          [A.ownerId, companyId, range.fromInstant, range.untilInstant, at],
        );
        return companySummary(row);
      };
      const SUMMARY = [
        'created',
        'currentUnassigned',
        'currentInProgress',
        'currentOverdue',
        'unknownResolved',
        'resolutions',
        'publicReplies',
      ];
      const companySummary = summary => pick(summary, SUMMARY);
      const mailCountsOf = async () => {
        const rows = await rowsOf(
          'SELECT status,count(*)::int AS n FROM "mailOutbox" WHERE "ownerId"=$1 GROUP BY status',
        );
        return Object.fromEntries(rows.map(row => [row.status, row.n]));
      };
      const inTransaction = (actor, work) => database.transaction(async tx => work(tx, await lockAccess(tx, actor)));
      const ticket = A.tickets.own1;
      const period = { ...parseMetricsQuery(new URLSearchParams()), includeTests: true };
      const companyPeriod = parseMetricsQuery(new URLSearchParams({ companyId: A.companies[0], includeTests: 'true' }));
      const channels = { mail: true, portal: true, push: false };

      // Tickets, search, counts, conversation and the overview feed.
      // The «Prioridad alta» link of the Resumen (queue=open&priority=elevated) is read too: B's cross ticket is open,
      // urgent, in A's company, requested by A.own1 and assigned to A's agent, so a missing "ownerId" shows up here.
      const elevatedQuery = query({ queue: 'open', priority: 'elevated' });
      const pageAndElevated = async actor => ({
        page: await getTicketPage(actor, query({})),
        elevated: await getTicketPage(actor, elevatedQuery),
      });
      await canary('getTicketPage', everyone, pageAndElevated, {
        sees: everyone,
        exact: {
          expected: async actor => {
            const rows = await visibleTickets(actor);
            const elevated = elevatedOf(rows).map(row => row.id);
            // Positive control: the team's list reaches own1's ticket, whose snapshot was planted.
            if (actor.role !== 'client')
              assert.ok(
                rows.some(row => row.requesterJobTitle === `${A.marker} cargo` && row.requesterTier === 'high'),
                'el canario siembra la instantánea de own1',
              );
            return {
              total: rows.length,
              ids: sorted(rows.map(row => row.id)),
              elevated: { total: elevated.length, ids: sorted(elevated) },
              // F2 r2 (m-1): the source and the snapshot of every ticket, by value, by role.
              priority: priorityFieldsOf(actor, rows),
              elevatedPriority: priorityFieldsOf(actor, elevatedOf(rows)),
            };
          },
          actual: read => ({
            total: read.page.total,
            ids: ids(read.page.items),
            elevated: { total: read.elevated.total, ids: ids(read.elevated.items) },
            priority: priorityFieldsIn(read.page.items),
            elevatedPriority: priorityFieldsIn(read.elevated.items),
          }),
        },
      });
      await canary('getTicketCounts', everyone, actor => getTicketCounts(actor), {
        exact: {
          expected: async actor => ticketCountsOf(actor, await visibleTickets(actor)),
          actual: counts => counts,
        },
      });
      // Not a manual figure: the expected values above really differ by actor (elevated: staff 3, manager1 2, own1 1),
      // and every «mine» counter is positive for some actor, with resolved and overdue on different ones (shapeA). A
      // count that ignored the actor's reach or the assignee, or swapped two «mine» filters, would fail.
      const byActor = [];
      for (const key of everyone) {
        const counts = ticketCountsOf(A.actors[key], await visibleTickets(A.actors[key]));
        byActor.push([
          key,
          counts.elevated,
          counts.mineInProgress,
          counts.mineResolved,
          counts.mineOverdue,
          counts.mineElevated,
        ]);
      }
      assert.deepEqual(byActor, [
        ['owner', 3, 1, 0, 1, 1],
        ['admin', 3, 0, 0, 0, 0],
        ['agent', 3, 1, 1, 0, 1],
        ['own1', 1, 0, 0, 0, 0],
        ['manager1', 2, 0, 0, 0, 0],
      ]);
      // Each card of the Resumen equals the total of the list it opens, under the same scopeFor (Dashboard 1). The
      // «Mis tickets» scope adds agent=<me>; «Sin asignar» with it is always empty.
      for (const key of everyone) {
        const actor = A.actors[key],
          counts = await getTicketCounts(actor);
        for (const [queue, field, mineField, priority] of [
          ['unassigned', 'unassigned', null, 'all'],
          ['inprogress', 'inProgress', 'mineInProgress', 'all'],
          ['resolved', 'resolved', 'mineResolved', 'all'],
          ['overdue', 'overdue', 'mineOverdue', 'all'],
          ['open', 'elevated', 'mineElevated', 'elevated'],
        ]) {
          const all = await getTicketPage(actor, query({ queue, priority }));
          assert.equal(all.total, counts[field], `${key}: tarjeta ${field} ≠ lista ${queue}`);
          const mine = await getTicketPage(actor, query({ queue, priority, agent: actor.member.id }));
          assert.equal(mine.total, mineField ? counts[mineField] : 0, `${key}: tarjeta ${field} (míos) ≠ lista`);
        }
      }
      // Both scopes of «Prioridad alta»: the mine list must keep the assignee filter (B's cross ticket is assigned to
      // A's agent, and A's agent holds one of the three elevated tickets of A, so all ≠ mine for that actor).
      const bothElevated = async actor => ({
        all: await getElevatedTickets(actor),
        mine: await getElevatedTickets(actor, { mine: true }),
      });
      await canary('getElevatedTickets', staff, bothElevated, {
        sees: staff,
        refused: clients,
        exact: {
          expected: async actor => {
            const rows = await visibleTickets(actor);
            const lists = elevatedListsOf(actor, rows);
            return {
              ...lists,
              // F2 r2 (m-1): the source and the snapshot of each ticket of «Prioridad alta», by value, by role.
              allPriority: priorityFieldsOf(actor, rowsWithIds(rows, lists.all)),
              minePriority: priorityFieldsOf(actor, rowsWithIds(rows, lists.mine)),
            };
          },
          actual: read => ({
            all: read.all.map(ticket => ticket.id),
            mine: read.mine.map(ticket => ticket.id),
            allPriority: priorityFieldsIn(read.all),
            minePriority: priorityFieldsIn(read.mine),
          }),
        },
      });
      await canary('getTicketDepartments', everyone, actor => getTicketDepartments(actor), {
        sees: staff,
        exact: {
          expected: async actor => departmentsOf(await visibleTickets(actor)),
          actual: departments => [...departments].sort(byKey('department')),
        },
      });
      await canary('getTicketFeed', everyone, actor => getTicketFeed(actor), {
        sees: everyone,
        exact: {
          expected: async actor => {
            const rows = await visibleTickets(actor);
            return {
              ids: sorted(rows.map(row => row.id)),
              total: rows.length,
              counts: ticketCountsOf(actor, rows),
              departments: departmentsOf(rows),
              alerts: await alertsOf(actor),
              // A client's feed carries no «Prioridad alta» at all.
              elevated: actor.role === 'client' ? null : elevatedListsOf(actor, rows),
              // F2 r2 (m-1): the source and the snapshot of every ticket of the feed and of its «Prioridad alta».
              priority: priorityFieldsOf(actor, rows),
              elevatedPriority:
                actor.role === 'client'
                  ? null
                  : {
                      all: priorityFieldsOf(actor, rowsWithIds(rows, elevatedListsOf(actor, rows).all)),
                      mine: priorityFieldsOf(actor, rowsWithIds(rows, elevatedListsOf(actor, rows).mine)),
                    },
            };
          },
          actual: feed => ({
            ids: ids(feed.tickets),
            total: feed.ticketPage.total,
            counts: feed.ticketCounts,
            departments: [...feed.ticketDepartments].sort(byKey('department')),
            alerts: alertsActual(feed.alertsPage),
            elevated:
              feed.elevatedTickets === undefined
                ? null
                : {
                    all: feed.elevatedTickets.all.map(ticket => ticket.id),
                    mine: feed.elevatedTickets.mine.map(ticket => ticket.id),
                  },
            priority: priorityFieldsIn(feed.tickets),
            elevatedPriority:
              feed.elevatedTickets === undefined
                ? null
                : {
                    all: priorityFieldsIn(feed.elevatedTickets.all),
                    mine: priorityFieldsIn(feed.elevatedTickets.mine),
                  },
          }),
        },
      });
      await canary('getContactPage', staff, actor => getContactPage(actor, 50), {
        sees: staff,
        refused: clients,
        exact: {
          expected: async actor => {
            const rows = await visibleTickets(actor),
              emails = [...new Set(rows.map(row => row.requesterEmail))].sort();
            return {
              total: emails.length,
              items: emails.map(email => {
                const mine = rows.filter(row => row.requesterEmail === email);
                return { email, total: mine.length, active: active(mine).length };
              }),
            };
          },
          actual: page => ({
            total: page.total,
            items: page.items.map(item => pick(item, ['email', 'total', 'active'])).sort(byKey('email')),
          }),
        },
      });
      await canary('getTicket', everyone, actor => getTicket(actor, ticket), { sees: everyone });
      // F2: the detail answers the new columns of own1's ticket by role: all five to owner and admin, the agent all but
      // the category (requesterTier), a client none. Expected from SQL by A's "ownerId", never from lib/server.ts
      // (PRIORITY_KEYS, above).
      await canary('getConversationPage', everyone, actor => getConversationPage(actor, ticket), {
        sees: everyone,
        exact: {
          expected: async actor => {
            const [row] = await rowsOf(
              'SELECT "prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName" FROM tickets WHERE id=$1 AND "ownerId"=$2',
              [ticket, A.ownerId],
            );
            // Positive control: plant gave the ticket a source and a snapshot of its own.
            assert.deepEqual(row, {
              prioritySource: 'tier',
              requesterTier: 'high',
              requesterJobTitle: `${A.marker} cargo`,
              requesterAreaId: A.area,
              requesterAreaName: `${A.marker} área`,
            });
            const keys =
              actor.role === 'client'
                ? []
                : PRIORITY_KEYS.filter(field => actor.role !== 'agent' || field !== 'requesterTier');
            return Object.fromEntries(keys.map(field => [field, row[field]]));
          },
          actual: page =>
            Object.fromEntries(
              PRIORITY_KEYS.filter(field => Object.hasOwn(page.ticket, field)).map(field => [
                field,
                page.ticket[field],
              ]),
            ),
        },
      });
      await canary('getMessageContext', everyone, actor => getMessageContext(actor, ticket, A.messages.own1), {
        sees: everyone,
      });
      await canary(
        'searchTicketMessages',
        everyone,
        actor => searchTicketMessages(actor, ticket, { q: 'mensaje', cursor: null, limit: 10 }),
        { sees: everyone },
      );
      await canary('getTicketFiles', everyone, actor => getTicketFiles(actor, ticket, new URLSearchParams()), {
        sees: everyone,
      });
      await canary('getTicketFollowers', staff, actor => getTicketFollowers(actor, ticket), {
        sees: staff,
        refused: clients,
      });
      await canary('getAlertsPage', everyone, actor => getAlertsPage(actor), {
        sees: everyone,
        exact: { expected: actor => alertsOf(actor), actual: alertsActual },
      });
      await canary('readTicketPresence', staff, actor => readTicketPresence(database, actor, ticket), {
        refused: clients,
      });
      await canary('readPublicTicketProgress', everyone, actor => readPublicTicketProgress(database, actor, ticket));
      await canary(
        'ticketEvents',
        staff,
        actor =>
          inTransaction(actor, async (tx, fresh) => {
            await lockTicket(tx, requireStaff(fresh), ticket);
            return ticketEvents(tx, fresh.ownerId, ticket);
          }),
        { sees: staff, refused: clients },
      );
      await canary(
        'ticketMailDelivery',
        staff,
        actor =>
          inTransaction(actor, async (tx, fresh) => {
            await lockTicket(tx, requireStaff(fresh), ticket);
            return ticketMailDelivery(tx, fresh.ownerId, ticket);
          }),
        { refused: clients },
      );
      await canary('getTicketSatisfaction', everyone, actor =>
        inTransaction(actor, async (tx, fresh) =>
          getTicketSatisfaction(tx, fresh, await lockTicket(tx, fresh, ticket)),
        ),
      );

      // Work organization: ticket organization, catalog, tasks, views, relations and saved replies.
      await canary('readTicketOrganization', everyone, actor => readTicketOrganization(actor, ticket), { sees: staff });
      await canary(
        'readOrganizationCatalog',
        everyone,
        actor => readOrganizationCatalog(actor, parseOrganizationCatalogQuery(new URLSearchParams())),
        { sees: staff },
      );
      await canary('listTicketTasks', staff, actor => listTicketTasks(actor, ticket), {
        sees: staff,
        refused: clients,
      });
      await canary('savedTicketViews', everyone, actor => savedTicketViews(actor), { sees: ['agent'] });
      await canary('listTicketRelations', staff, actor => listTicketRelations(actor, ticket), {
        sees: staff,
        refused: clients,
      });
      await canary('getSavedReplies', everyone, actor => getSavedReplies(actor), { sees: staff });

      // Companies, members, team.
      await canary('getCustomerCompanies', everyone, actor => getCustomerCompanies(actor), { sees: everyone });
      await canary('getCustomerCompany', everyone, actor => getCustomerCompany(actor, A.companies[0]), {
        sees: everyone,
      });
      await canary('getMember', everyone, actor => getMember(actor, A.actors.own1.member.id), { sees: everyone });
      // F1: the people of /api/workspace (with the category for the owner and the admin only, m-5) and the areas.
      await canary('listWorkspaceMembers', everyone, actor => listWorkspaceMembers(actor), {
        sees: staff,
        exact: {
          expected: async actor =>
            actor.role === 'client'
              ? []
              : (
                  await pool.query(
                    `SELECT id,"userTier","jobTitle","areaId" FROM members WHERE "ownerId"=$1
                     ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'agent' THEN 2 ELSE 3 END, name`,
                    [A.ownerId],
                  )
                ).rows.map(row => (actor.role === 'agent' ? { ...row, userTier: undefined } : row)),
          actual: result =>
            result.map(row => ({ id: row.id, userTier: row.userTier, jobTitle: row.jobTitle, areaId: row.areaId })),
        },
      });
      await canary('listMemberAreas', everyone, actor => listMemberAreas(actor), {
        sees: [...staff, 'own1'],
        exact: {
          expected: async actor =>
            (actor.role === 'client'
              ? await pool.query(
                  'SELECT a.id FROM "memberAreas" a JOIN members m ON m."areaId"=a.id AND m."ownerId"=a."ownerId" WHERE m.id=$1 AND m."ownerId"=$2',
                  [actor.member.id, A.ownerId],
                )
              : await pool.query('SELECT id FROM "memberAreas" WHERE "ownerId"=$1 ORDER BY archived, lower(name), id', [
                  A.ownerId,
                ])
            ).rows.map(row => row.id),
          actual: result => result.map(area => area.id),
        },
      });
      // F2: the requester snapshot a new ticket is born with (lib/ticket-requester.ts), read in the transaction of the
      // creation by the workspace's "ownerId". Internal: it never reaches an answer, so only owner and admin run it (the
      // category is theirs). A's own1, exactly from SQL; B's own1 through A, nothing (the defaults, no category).
      await canary(
        'lockRequesterSnapshot',
        admins,
        actor =>
          inTransaction(actor, async (tx, fresh) => ({
            own: await lockRequesterSnapshot(tx, fresh.ownerId, A.actors.own1.member.id),
            foreign: await lockRequesterSnapshot(tx, fresh.ownerId, B.actors.own1.member.id),
          })),
        {
          sees: admins,
          exact: {
            expected: async () => {
              const [row] = await rowsOf(
                `SELECT m."userTier" AS "requesterTier",m."jobTitle" AS "requesterJobTitle",m."areaId" AS "requesterAreaId",a.name AS "requesterAreaName"
                   FROM members m LEFT JOIN "memberAreas" a ON a.id=m."areaId" AND a."ownerId"=$2
                  WHERE m.id=$1 AND m."ownerId"=$2`,
                [A.actors.own1.member.id, A.ownerId],
              );
              assert.equal(row.requesterTier, 'high', 'own1 de A tiene la categoría Alta (seed).');
              return { own: row, foreign: { ...NO_REQUESTER_SNAPSHOT } };
            },
            actual: result => ({ own: { ...result.own }, foreign: { ...result.foreign } }),
          },
        },
      );
      await canary('notificationRecipients', staff, actor => notificationRecipients(actor, null));
      await canary('listAssignmentRules', admins, actor => listAssignmentRules(actor), {
        sees: admins,
        refused: notAdmins,
      });
      await canary('listAgentAvailability', staff, actor => listAgentAvailability(actor), {
        sees: staff,
        refused: clients,
      });

      // Agent metrics and company reports (operational and monthly).
      const inPeriod = [A.ownerId, period.fromInstant, period.untilInstant];
      const AGENT_METRICS = ['memberId', 'currentOpen', 'publicReplies', 'resolutions', 'slaMet', 'slaBreached'];
      await canary(
        'getAgentMetrics',
        admins,
        actor => inTransaction(actor, (tx, fresh) => getAgentMetrics(tx, fresh, period)),
        {
          sees: admins,
          refused: notAdmins,
          exact: {
            expected: async () => {
              const count = (rows, id, field = 'n') => rows.find(row => row.id === id)?.[field] ?? 0;
              const open = await rowsOf(
                `SELECT "assigneeMemberId" AS id,count(*)::int AS n FROM tickets
                 WHERE "ownerId"=$1 AND status NOT IN ('resolved','closed') AND "assigneeMemberId" IS NOT NULL GROUP BY 1`,
              );
              const replies = await rowsOf(
                `SELECT m."authorMemberId" AS id,count(*)::int AS n FROM messages m JOIN tickets t ON t.id=m."ticketId" AND t."ownerId"=m."ownerId"
                 WHERE m."ownerId"=$1 AND m.kind='reply' AND m."authorRole" IN ('owner','admin','agent') AND m."authorMemberId" IS NOT NULL
                   AND m."createdAt">=$2 AND m."createdAt"<$3 GROUP BY 1`,
                inPeriod,
              );
              const outcomes = await rowsOf(
                `SELECT o."actorMemberId" AS id,count(*)::int AS n,
                   count(*) FILTER (WHERE o."resolvedAt"<=o."dueAt")::int AS met,count(*) FILTER (WHERE o."resolvedAt">o."dueAt")::int AS breached
                 FROM "ticketSlaOutcomes" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId"
                 WHERE o."ownerId"=$1 AND o."resolvedAt">=$2 AND o."resolvedAt"<$3 GROUP BY 1`,
                inPeriod,
              );
              const staffRows = await rowsOf(
                `SELECT id FROM members WHERE "ownerId"=$1 AND "organizationId"=$2 AND role IN ('owner','admin','agent') ORDER BY id`,
                [A.ownerId, A.organizationId],
              );
              const unmeasured = await rowsOf(
                `SELECT count(*)::int AS n FROM tickets t WHERE t."ownerId"=$1 AND t.status='resolved'
                 AND NOT EXISTS (SELECT 1 FROM "ticketSlaOutcomes" o WHERE o."ownerId"=$1 AND o."ticketId"=t.id)`,
              );
              const agentOf = id => ({
                memberId: id,
                currentOpen: count(open, id),
                publicReplies: count(replies, id),
                resolutions: count(outcomes, id),
                slaMet: count(outcomes, id, 'met'),
                slaBreached: count(outcomes, id, 'breached'),
              });
              return {
                agents: staffRows.map(row => agentOf(row.id)).sort(byKey('memberId')),
                unattributedResolutions: count(outcomes, null),
                historicalResolvedWithoutMeasurement: unmeasured[0].n,
              };
            },
            actual: report => ({
              agents: report.agents.map(row => pick(row, AGENT_METRICS)).sort(byKey('memberId')),
              unattributedResolutions: report.coverage.unattributedResolutions,
              historicalResolvedWithoutMeasurement: report.coverage.historicalResolvedWithoutMeasurement,
            }),
          },
        },
      );
      // F6 — Balance mensual: the previous and the running month of Santiago. B has a breached resolution of A's agent
      // in A's company, and a reply and a status change of A's agent on A's own1, another day (crossB).
      const previousMonth = shiftMonth(metricsDate(new Date()).slice(0, 7), -1);
      const monthlyQuery = parseMonthlyMetricsQuery(
        new URLSearchParams({ from: previousMonth, months: '2', includeTests: 'true' }),
      );
      const runA = (sql, values) => pool.query(sql, values);
      // Admins get the team; the agent only their own row (scope self).
      await canary(
        'getMonthlyMetrics',
        staff,
        actor => inTransaction(actor, (tx, fresh) => getMonthlyMetrics(tx, fresh, monthlyQuery)),
        {
          sees: staff,
          refused: clients,
          exact: {
            expected: actor =>
              monthlyExpected(runA, A, monthlyQuery, { person: actor.role === 'agent' ? actor.member.id : null }),
            actual: monthlyActual,
          },
        },
      );
      await canary(
        'getCompanyOperationalReport',
        staff,
        actor => getCompanyOperationalReport(actor, companyPeriod, new Date(), database),
        {
          sees: staff,
          refused: clients,
          exact: {
            expected: () => companySummaryOf(A.companies[0], companyPeriod),
            actual: report => companySummary(report.summary),
          },
        },
      );
      const reportsSql = 'SELECT id FROM "companyMonthlyReports" WHERE "ownerId"=$1 AND "companyId"=$2';
      await canary('listMonthlyReports', staff, actor => listMonthlyReports(actor, A.companies[0], null, database), {
        refused: clients,
        exact: {
          expected: () => idsOf(reportsSql, [A.ownerId, A.companies[0]]),
          actual: page => page.items.map(item => item.id).sort(),
        },
      });
      // The snapshot was taken by createMonthlyReport after shapeA and crossB; nothing has changed A's tickets since.
      await canary('getMonthlyReport', staff, actor => getMonthlyReport(actor, A.report.id, database), {
        sees: staff,
        refused: clients,
        exact: {
          expected: () => companySummaryOf(A.companies[0], monthlyReportPeriod(A.companies[0], month, true)),
          actual: saved => companySummary(saved.report.summary),
        },
      });

      // Knowledge and articles.
      await canary('listKnowledge', everyone, actor => listKnowledge(actor, {}, database), { sees: staff });
      await canary('getKnowledge', staff, actor => getKnowledge(actor, A.article, null, database), {
        sees: staff,
        refused: clients,
        status: 404,
      });
      await canary('knowledgeWorkspaceArticles', everyone, actor => knowledgeWorkspaceArticles(actor, database), {
        sees: staff,
      });
      await canary('listLegacyKnowledge', staff, actor => listLegacyKnowledge(actor, {}, database), {
        sees: staff,
        refused: clients,
      });
      await canary('getLegacyKnowledge', staff, actor => getLegacyKnowledge(actor, A.article, database), {
        sees: staff,
        refused: clients,
      });

      // Equipment.
      await canary('listEquipment', staff, actor => listEquipment(actor), { sees: staff, refused: clients });
      await canary('equipmentHistory', staff, actor => equipmentHistory(actor, A.asset), {
        sees: staff,
        refused: clients,
      });
      await canary('listOwnEquipment', everyone, actor => listOwnEquipment(actor), { sees: ['own1'] });
      await canary('listTicketEquipment', everyone, actor => listTicketEquipment(actor, ticket), { sees: everyone });

      // Business export, communications and the control account's reads.
      // Counted before each export: the export appends its own securityAudit row only after reading every table.
      await canary('createBusinessExport', admins, actor => createBusinessExport(actor, database, storage), {
        sees: admins,
        refused: notAdmins,
        exact: {
          expected: async () => {
            const rows = {};
            for (const table of BUSINESS_EXPORT_TABLES) {
              const attached = table === 'attachments' ? " AND status='attached'" : '';
              const [row] = await rowsOf(`SELECT count(*)::int AS n FROM "${table}" WHERE "ownerId"=$1${attached}`);
              rows[table] = row.n;
            }
            const files = await rowsOf('SELECT id FROM attachments WHERE "ownerId"=$1 AND status=\'attached\'');
            return { rows, files: files.map(file => file.id).sort() };
          },
          actual: exported => ({
            rows: Object.fromEntries(exported.tables.map(table => [table.name, table.rows.length])),
            files: exported.files.map(file => file.attachmentId).sort(),
          }),
        },
      });
      await canary('portalNotices', everyone, actor => portalNotices(database, actor));
      await canary('listCampaigns', staff, actor => listCampaigns(database, actor), { sees: staff });
      await canary(
        'previewCampaign',
        staff,
        actor => previewCampaign(database, actor, { kind: 'service', audience: { type: 'all' }, channels }),
        {
          sees: staff,
          exact: {
            // A 'service' notice ignores opt-outs; every member of A is active, with an account and a valid address.
            expected: async () => {
              const people = await rowsOf(
                `SELECT count(*)::int AS n FROM members WHERE "ownerId"=$1 AND "organizationId"=$2
                 AND status='active' AND "userId" IS NOT NULL AND NOT COALESCE("isTest",false)`,
                [A.ownerId, A.organizationId],
              );
              const companies = await rowsOf(
                'SELECT id FROM "customerCompanies" WHERE "ownerId"=$1 AND "organizationId"=$2',
                [A.ownerId, A.organizationId],
              );
              const n = people[0].n;
              return { audience: n, mail: n, portal: n, companies: companies.map(company => company.id).sort() };
            },
            actual: preview => ({
              audience: preview.audience,
              mail: preview.mail,
              portal: preview.portal,
              companies: preview.companies.map(company => company.id).sort(),
            }),
          },
        },
      );
      await canary('listControlAccounts', staff, actor => listControlAccounts(database, actor), { sees: staff });
      await canary('listControlJobs', staff, actor => listControlJobs(database, actor));
      await canary(
        'listInvitationAccounts',
        staff,
        actor => listInvitationAccounts(database, actor.ownerId, actor.organizationId),
        { sees: staff },
      );

      // Automation.
      // Each one-row read is compared by value with A's row; B's has another version (seedConfig).
      const SETTINGS_FIELDS = ['enabled', 'activatedAt', 'version', 'updatedAt'];
      await canary('getAutomationSettings', admins, actor => getAutomationSettings(actor), {
        sees: admins,
        refused: notAdmins,
        exact: {
          expected: async () =>
            pick(
              (
                await rowsOf(
                  'SELECT enabled,"activatedAt",version,"updatedAt" FROM "automationSettings" WHERE "ownerId"=$1',
                )
              )[0],
              SETTINGS_FIELDS,
            ),
          actual: result => pick(result.settings, SETTINGS_FIELDS),
        },
      });
      await canary('listAutomationRules', admins, actor => listAutomationRules(actor), {
        sees: admins,
        refused: notAdmins,
      });
      // A's rule, which also has a version of B pointing at it (crossConfig).
      await canary(
        'listAutomationRuleVersions',
        admins,
        actor => listAutomationRuleVersions(actor, A.canary.automationRule),
        { sees: admins, refused: notAdmins },
      );
      await canary('listTaskTemplates', staff, actor => listTaskTemplates(actor), { sees: staff, refused: clients });
      await canary('listAutomationExecutions', admins, actor => listAutomationExecutions(actor), {
        sees: admins,
        refused: notAdmins,
      });

      // Requirements (fulfillment) and satisfaction.
      await canary('readFulfillment', everyone, actor => readFulfillment(actor, ticket), { sees: everyone });
      await canary('listFulfillments', staff, actor => listFulfillments(actor, 'all'), {
        sees: staff,
        refused: clients,
        exact: {
          expected: async () => {
            const rows = await rowsOf(
              `SELECT f."ticketId" FROM "ticketFulfillment" f JOIN tickets t ON t.id=f."ticketId" AND t."ownerId"=f."ownerId"
               WHERE f."ownerId"=$1`,
            );
            return { all: rows.length, ids: sorted(rows.map(row => row.ticketId)) };
          },
          actual: list => ({ all: list.counts.all, ids: sorted(list.items.map(item => item.ticketId)) }),
        },
      });
      await canary('listOwnFulfillments', everyone, actor => listOwnFulfillments(actor), { sees: everyone });
      await canary(
        'getSatisfactionReport',
        admins,
        actor => inTransaction(actor, (tx, fresh) => getSatisfactionReport(tx, fresh, period, null)),
        {
          sees: admins,
          refused: notAdmins,
          exact: {
            expected: async () => {
              const where = '"ownerId"=$1 AND "resolvedAt">=$2 AND "resolvedAt"<$3';
              const [totals] = await rowsOf(
                `SELECT count(*)::int AS invitations,count(score)::int AS responses,avg(score)::float8 AS "averageScore"
                 FROM "ticketSatisfaction" WHERE ${where}`,
                inPeriod,
              );
              const agents = await rowsOf(
                `SELECT DISTINCT "resolverMemberId" AS id FROM "ticketSatisfaction" WHERE ${where}`,
                inPeriod,
              );
              const companies = await rowsOf(
                `SELECT DISTINCT "customerCompanyId" AS id FROM "ticketSatisfaction" WHERE ${where}`,
                inPeriod,
              );
              return {
                totals: { ...totals },
                agents: agents.map(row => row.id).sort(),
                companies: companies.map(row => row.id).sort(),
              };
            },
            actual: report => ({
              totals: {
                invitations: report.totals.invitations,
                responses: report.totals.responses,
                averageScore: report.totals.averageScore,
              },
              agents: report.agents.map(row => row.id).sort(),
              companies: report.companies.map(row => row.id).sort(),
            }),
          },
        },
      );

      // Service context and policies.
      await canary(
        'listServiceContext',
        staff,
        actor => listServiceContext(actor, new URLSearchParams({ resource: 'assets', companyId: A.companies[0] })),
        { sees: staff, refused: clients },
      );
      await canary('readTicketServiceContext', staff, actor => readTicketServiceContext(actor, ticket), {
        sees: staff,
        refused: clients,
      });
      await canary('assetTicketHistory', staff, actor => assetTicketHistory(actor, A.asset, null), {
        sees: staff,
        refused: clients,
      });
      // The health row carries A's marker (positive control); the main row is compared by value (seedConfig, B first).
      const REMINDER_CONFIG_FIELDS = ['enabled', 'activatedAt', 'version', 'updatedAt'];
      await canary('getServiceReminderConfig', staff, actor => getServiceReminderConfig(actor), {
        sees: staff,
        refused: clients,
        exact: {
          expected: async () => {
            const [row] = await rowsOf(
              'SELECT enabled,"activatedAt",version,"updatedAt" FROM "serviceContextNotificationSettings" WHERE "ownerId"=$1',
            );
            assert.ok(row, 'A tiene su configuración de recordatorios de servicio');
            return pick(row, REMINDER_CONFIG_FIELDS);
          },
          actual: config => pick(config, REMINDER_CONFIG_FIELDS),
        },
      });
      // Each person of A has a reminder of A and one of B addressed to them (crossConfig).
      await canary('listServiceReminders', staff, actor => listServiceReminders(actor, new URLSearchParams()), {
        sees: staff,
        refused: clients,
      });
      await canary('listServicePolicies', admins, actor => database.transaction(tx => listServicePolicies(tx, actor)), {
        refused: notAdmins,
        exact: {
          expected: async () => {
            const rows = await rowsOf('SELECT id,"scopeKey" FROM "servicePolicies" WHERE "ownerId"=$1');
            return {
              ids: rows.map(row => row.id).sort(),
              defaultId: rows.find(row => row.scopeKey === 'default')?.id ?? null,
            };
          },
          actual: list => ({ ids: list.policies.map(item => item.id).sort(), defaultId: list.defaultPolicy.id }),
        },
      });
      // A has only its default policy, so its first company inherits it; B has an exact one for that company.
      await canary(
        'getServicePolicy',
        admins,
        actor => database.transaction(tx => getServicePolicy(tx, actor, A.companies[0])),
        {
          refused: notAdmins,
          exact: {
            expected: async () => {
              const rows = await rowsOf(
                'SELECT "scopeKey" FROM "servicePolicies" WHERE "ownerId"=$1 AND "scopeKey"=ANY($2::text[])',
                [A.ownerId, [A.companies[0], 'default']],
              );
              assert.deepEqual(
                rows.map(row => row.scopeKey),
                ['default'],
                'A solo tiene su política por defecto',
              );
              return { id: null, override: false, sourceScopeKey: 'default' };
            },
            actual: view => pick(view, ['id', 'override', 'sourceScopeKey']),
          },
        },
      );
      const ESCALATION_FIELDS = [
        'enabled',
        'unansweredMinutes',
        'overdueMinutes',
        'recipientMemberIds',
        'activatedAt',
        'version',
      ];
      await canary(
        'getEscalationPolicy',
        admins,
        actor => inTransaction(actor, (tx, fresh) => getEscalationPolicy(tx, requireAdmin(fresh).ownerId)),
        {
          refused: notAdmins,
          exact: {
            expected: async () => {
              const [row] = await rowsOf('SELECT * FROM "escalationSettings" WHERE "ownerId"=$1');
              return pick({ ...row, recipientMemberIds: JSON.parse(row.recipientMemberIdsJson) }, ESCALATION_FIELDS);
            },
            actual: policy => pick(policy, ESCALATION_FIELDS),
          },
        },
      );

      // Security, access requests and classification.
      await canary('listSecurityAudit', admins, actor => listSecurityAudit(actor, null, database), {
        sees: admins,
        refused: notAdmins,
      });
      const statusesOf = rows => rows.map(row => pick(row, ['status', 'count'])).sort(byKey('status'));
      const statusRows = async table => {
        const rows = await rowsOf(
          `SELECT status,count(*)::int AS count FROM "${table}" WHERE "ownerId"=$1 GROUP BY status`,
        );
        return statusesOf(rows);
      };
      await canary('getSecurityHealth', admins, actor => getSecurityHealth(actor, database), {
        refused: notAdmins,
        exact: {
          expected: async () => ({
            mail: await statusRows('mailOutbox'),
            inbound: await statusRows('inboundMailJobs'),
          }),
          actual: health => ({ mail: statusesOf(health.mail), inbound: statusesOf(health.inbound) }),
        },
      });
      // A's request, and one of B filed under A's organization (crossConfig).
      await canary('readAccessRequests', admins, actor => readAccessRequests(actor), {
        sees: admins,
        refused: notAdmins,
      });
      await canary('previewUnclassified', admins, actor => previewUnclassified(actor), {
        sees: admins,
        refused: notAdmins,
        exact: {
          expected: async () => {
            const rows = await rowsOf('SELECT id FROM tickets WHERE "ownerId"=$1 AND "categorySource" IS NULL');
            return { total: rows.length, ids: sorted(rows.map(row => row.id)) };
          },
          actual: preview => ({ total: preview.total, ids: sorted(preview.items.map(item => item.ticketId)) }),
        },
      });

      // Mail, notifications, settings and brand: keyed by the actor's ownerId.
      await canary('getMailStatus', staff, actor => getMailStatus(actor.ownerId), {
        exact: {
          expected: mailCountsOf,
          actual: status => Object.fromEntries(Object.entries(status.counts).filter(([, total]) => total > 0)),
        },
      });
      await canary('listNotifications', staff, actor => listNotifications(actor.ownerId), {
        exact: {
          expected: () => idsOf('SELECT id FROM "mailOutbox" WHERE "ownerId"=$1'),
          actual: list => list.map(item => item.id).sort(),
        },
      });
      // The configuration carries the ownerId it belongs to. The decoy's row precedes A's (seedDecoy): unfiltered, the
      // read would return the decoy's ownerId.
      await canary('getNotificationConfig', staff, actor => getNotificationConfig(actor.ownerId), {
        exact: {
          expected: () => ({ ownerId: A.ownerId }),
          actual: config => ({ ownerId: config.ownerId }),
        },
      });
      await canary('getReminderHealth', staff, actor => getReminderHealth(actor.ownerId), { sees: staff });
      await canary('getEvolutionFeatures', everyone, actor => getEvolutionFeatures(actor.ownerId), {
        exact: {
          expected: async () => ({
            version: (await rowsOf('SELECT version FROM "evolutionFeatures" WHERE "ownerId"=$1'))[0].version,
          }),
          actual: features => ({ version: features.version }),
        },
      });
      await canary('getSettings', everyone, actor => getSettings(actor.ownerId), { sees: everyone });
      const workspaceOfA = async () => ({
        workspaceId: (await rowsOf('SELECT id FROM organizations WHERE "ownerId"=$1'))[0].id,
      });
      await canary('workspaceDeliveryContext', everyone, actor => workspaceDeliveryContext(database, actor.ownerId), {
        exact: { expected: workspaceOfA, actual: context => ({ workspaceId: context.workspaceId }) },
      });
      await canary('workspaceBrandByOwner', everyone, actor => workspaceBrandByOwner(database, actor.ownerId), {
        exact: { expected: workspaceOfA, actual: brand => ({ workspaceId: brand.workspaceId }) },
      });
      await canary('readLogo', everyone, actor => readLogo(actor.ownerId), { sees: everyone });
      // Each person of A has a subscription of A on one endpoint, and one of B on another endpoint (crossConfig).
      const subscriptionOf = async (actor, endpoint) =>
        (
          await rowsOf(
            'SELECT id FROM "pushSubscriptions" WHERE "ownerId"=$1 AND "memberId"=$2 AND endpoint=$3 AND active',
            [A.ownerId, actor.member.id, endpoint],
          )
        )[0]?.id ?? null;
      await canary(
        'getPushSubscriptionStatus',
        everyone,
        async actor => ({
          own: await getPushSubscriptionStatus(actor, OWN_PUSH),
          cross: await getPushSubscriptionStatus(actor, CROSS_PUSH),
        }),
        {
          exact: {
            expected: async actor => ({
              own: await subscriptionOf(actor, OWN_PUSH),
              cross: await subscriptionOf(actor, CROSS_PUSH),
            }),
            actual: status => ({ own: status.own.subscriptionId, cross: status.cross.subscriptionId }),
          },
        },
      );

      // Bita (assistant) reads: the desk summary, suggestions and recap of a ticket.
      await canary('readDeskSummary', staff, actor => readDeskSummary(actor), {
        exact: {
          expected: async actor => {
            const open = active(await visibleTickets(actor)),
              at = Date.now();
            return {
              activos: open.length,
              sin_asignar: open.filter(row => !row.assigneeMemberId).length,
              en_proceso: open.filter(row => row.assigneeMemberId).length,
              vencidos: open.filter(row => Date.parse(row.dueAt) < at).length,
            };
          },
          actual: summary => ({
            activos: summary.totales.activos,
            sin_asignar: summary.totales.sin_asignar,
            en_proceso: summary.totales.en_proceso,
            vencidos: summary.totales.vencidos,
          }),
        },
      });
      await canary('readSuggestions', staff, actor => readSuggestions(actor, ticket));
      await canary('readRecap', staff, actor => readRecap(actor, ticket));

      assert.equal(new Set(ran).size, ran.length, 'Cada lectura del canario se declara una sola vez.');
    } finally {
      await removeCanary();
      for (const table of CANARY_TABLES)
        assert.equal(
          (await pool.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "ownerId"=ANY($1::text[])`, [owners]))
            .rows[0].n,
          0,
          `El canario dejó filas en ${table}`,
        );
    }
  });

  await isolationCase('other-workspace-unchanged', async () => {
    assert.deepEqual(await fingerprint(B), untouchedB, 'Ningún intento desde A cambió datos de B.');
  });

  console.log(
    JSON.stringify({ result: 'PASS', workspaces: 2, companiesPerWorkspace: 2, cases: passed, externalRequests: 0 }),
  );
} finally {
  for (const table of [
    ...CANARY_TABLES,
    'controlCampaignRecipients',
    'controlCampaigns',
    'communicationOptOuts',
    'ticketPresence',
    'agentAvailability',
    'savedTicketViews',
    'assignmentRules',
    'attachments',
    'messages',
    // F1: the CSV import with equipment records who assigned it (actorMemberId → members).
    'serviceContextEvents',
    'customerAssets',
    'articles',
    'tickets',
    'members',
    'memberAreas',
    'customerCompanies',
    'workspaceProfiles',
  ])
    await pool.query(`DELETE FROM "${table}" WHERE "ownerId"=ANY($1::text[])`, [owners]);
  // The decoy has no audit row: it leaves nothing behind.
  await pool.query('DELETE FROM "notificationSettings" WHERE "ownerId"=$1', [DECOY.ownerId]);
  await pool.query('DELETE FROM "settings" WHERE "ownerId"=$1', [DECOY.ownerId]);
  await pool.query('DELETE FROM "workspaceProfiles" WHERE "ownerId"=$1', [DECOY.ownerId]);
  await pool.query('DELETE FROM "organizations" WHERE "ownerId"=$1', [DECOY.ownerId]);
  // securityAudit is append-only (0012 trigger) and references organizations: a workspace whose export left an audit
  // row keeps its bare organization row, like the other database checks do. Everything else is removed.
  await pool.query(
    `DELETE FROM organizations o WHERE o."ownerId"=ANY($1::text[])
       AND NOT EXISTS (SELECT 1 FROM "securityAudit" a WHERE a."ownerId"=o."ownerId")`,
    [owners],
  );
  for (const table of ['members', 'memberAreas', 'tickets', 'messages', 'attachments'])
    assert.equal(
      (await pool.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "ownerId"=ANY($1::text[])`, [owners])).rows[0]
        .n,
      0,
      `Limpieza incompleta en ${table}`,
    );
  await pool.end();
  await getPool().end();
  console.log('Limpieza del aislamiento F0: PASS.');
}
