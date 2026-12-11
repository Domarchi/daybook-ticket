import { z } from 'zod';

/**
 * The shapes the app reads from Daybook Ticket. Only the fields the app uses are declared, and unknown fields are
 * ignored, so the server can add to its answers without breaking a phone that has not been updated yet.
 */
const nullableText = z.string().nullish();

export const memberSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['owner', 'admin', 'agent', 'client']),
  status: z.string(),
  customerCompanyId: nullableText,
  phone: nullableText,
  phoneConfirmedAt: nullableText,
  hasAccount: z.boolean().optional(),
  companyAccess: z.string().nullish(),
  invitationExpiresAt: nullableText,
  isTest: z.boolean().optional(),
});
export type Member = z.infer<typeof memberSchema>;

export const ticketSchema = z.object({
  id: z.number().int(),
  subject: z.string(),
  requesterName: z.string(),
  requesterMemberId: nullableText,
  customerCompanyId: nullableText,
  version: z.number().int(),
  department: z.string(),
  assignee: z.string().nullish(),
  assigneeMemberId: nullableText,
  status: z.enum(['open', 'pending', 'resolved', 'closed']),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  createdAt: z.string(),
  updatedAt: z.string(),
  dueAt: nullableText,
  requirement: nullableText,
  faultGroup: nullableText,
  faultElement: nullableText,
  categorySource: nullableText,
  categoryConfidence: nullableText,
});
export type Ticket = z.infer<typeof ticketSchema>;

export const alertSchema = z.object({
  id: z.string(),
  event: z.string(),
  ticketId: z.number().int(),
  subject: z.string(),
  createdAt: z.string(),
  readAt: nullableText,
  historical: z.boolean().optional(),
});
export type Alert = z.infer<typeof alertSchema>;

export const alertsPageSchema = z.object({
  items: z.array(alertSchema),
  unreadCount: z.number().int(),
  nextCursor: nullableText,
});

const countsSchema = z.object({
  all: z.number(),
  active: z.number(),
  unassigned: z.number(),
  inProgress: z.number(),
  resolved: z.number(),
  closed: z.number(),
  mine: z.number(),
  overdue: z.number(),
});

/** What the periodic check returns: who is looking, their recent tickets and their alerts. */
export const feedSchema = z.object({
  viewer: memberSchema,
  tickets: z.array(ticketSchema),
  ticketCounts: countsSchema,
  alertsPage: alertsPageSchema,
  ticketDepartments: z.array(z.object({ department: z.string(), total: z.number() })).optional(),
});
export type Feed = z.infer<typeof feedSchema>;

export const workspaceSchema = feedSchema.extend({
  workspaceId: z.string(),
  workspaceName: z.string(),
  companies: z.array(z.object({ id: z.string(), name: z.string() })),
  members: z.array(memberSchema),
  settings: z.object({
    brandName: nullableText,
    departments: z.array(z.string()),
    tagline: z.string().nullish(),
    notificationMemberIds: z.array(z.string()).optional(),
  }),
  /** Functions the workspace turned on (the web's `evolution.features`); missing means off. */
  evolution: z
    .object({ features: z.record(z.string(), z.boolean()) })
    .partial()
    .nullish(),
  /** Help-centre articles (published ones for clients, when the knowledge function is on). */
  articles: z
    .array(
      z.object({ id: z.number(), title: z.string(), category: z.string(), body: z.string(), updatedAt: z.string() }),
    )
    .optional(),
});
export type WorkspaceData = z.infer<typeof workspaceSchema>;

export const ticketPageSchema = z.object({
  items: z.array(ticketSchema),
  total: z.number().int(),
  nextCursor: nullableText,
});

export const attachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  contentType: z.string(),
});

export const messageSchema = z.object({
  id: z.number().int(),
  ticketId: z.number().int(),
  author: z.string(),
  authorMemberId: nullableText,
  authorRole: z.string().nullish(),
  body: z.string(),
  bodyFormat: z.string().nullish(),
  kind: z.enum(['request', 'reply', 'note']),
  createdAt: z.string(),
  attachments: z.array(attachmentSchema).default([]),
});
export type Message = z.infer<typeof messageSchema>;

export const conversationSchema = z.object({
  ticket: ticketSchema,
  messages: z.array(messageSchema),
  nextCursor: nullableText,
});

export const equipmentSchema = z.object({
  id: z.string(),
  assetTag: nullableText,
  name: z.string(),
  category: z.string(),
  serial: z.string().nullish(),
  model: z.string().nullish(),
  companyName: nullableText,
});
export type Equipment = z.infer<typeof equipmentSchema>;
export const equipmentListSchema = z.object({ equipment: z.array(equipmentSchema) });

export const stageSchema = z.enum(['requested', 'in_progress', 'ready', 'delivered', 'cancelled']);
export type Stage = z.infer<typeof stageSchema>;

export const ownFulfillmentSchema = z.object({
  ticketId: z.number().int(),
  subject: z.string(),
  requirement: nullableText,
  stage: stageSchema,
  expectedOn: nullableText,
  delayReason: nullableText,
  delayNote: nullableText,
  updatedAt: z.string(),
  overdue: z.boolean(),
});
export type OwnFulfillment = z.infer<typeof ownFulfillmentSchema>;
export const ownFulfillmentsSchema = z.object({ items: z.array(ownFulfillmentSchema) });

export const fulfillmentViewSchema = z.object({
  fulfillment: z
    .object({
      stage: stageSchema,
      expectedOn: nullableText,
      delayReason: nullableText,
      delayNote: nullableText,
      overdue: z.boolean().optional(),
      version: z.number().int().optional(),
    })
    .nullable(),
  canConfirmReceipt: z.boolean().optional(),
  /** The team may start following a ticket that asks for something. */
  canStart: z.boolean().optional(),
  requirement: nullableText,
  deliveredAssetTag: nullableText,
  today: z.string().optional(),
});
export type FulfillmentView = z.infer<typeof fulfillmentViewSchema>;

export const ticketEventSchema = z.object({
  id: z.union([z.string(), z.number()]),
  action: z.string(),
  actorName: z.string().nullish(),
  beforeValue: z.string().nullish(),
  afterValue: z.string().nullish(),
  createdAt: z.string(),
});
export type TicketEvent = z.infer<typeof ticketEventSchema>;
export const ticketEventsSchema = z.object({ events: z.array(ticketEventSchema) });

export const savedReplySchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string().nullish(),
  body: z.string(),
});
export type SavedReply = z.infer<typeof savedReplySchema>;
export const savedRepliesSchema = z.object({ savedReplies: z.array(savedReplySchema) });

/** A piece of equipment in the team's inventory (lib/client-equipment-model.ts `EquipmentItem`). */
export const inventoryItemSchema = z.object({
  id: z.string(),
  assetTag: nullableText,
  name: z.string(),
  category: z.string(),
  serial: z.string().nullish(),
  model: z.string().nullish(),
  companyId: z.string(),
  companyName: z.string().nullish(),
  assignedMemberId: nullableText,
  assignedName: nullableText,
  archived: z.boolean().optional(),
  version: z.number().int(),
  updatedAt: z.string().optional(),
});
export type InventoryItem = z.infer<typeof inventoryItemSchema>;
const inventoryClientSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  companyId: nullableText,
  companyName: nullableText,
});
export type InventoryClient = z.infer<typeof inventoryClientSchema>;
export const inventorySchema = z.object({
  equipment: z.array(inventoryItemSchema),
  clients: z.array(inventoryClientSchema).default([]),
  clientsWithoutEquipment: z.array(inventoryClientSchema).default([]),
});
export type Inventory = z.infer<typeof inventorySchema>;

export const invitedSchema = z.object({
  member: memberSchema.partial().optional(),
  invitationUrl: z.string().optional(),
});
export const linkSchema = z.object({ url: z.string(), expiresAt: z.string().optional() });
export const companySchema = z.object({ id: z.string(), name: z.string() });
export const equipmentHistorySchema = z.object({
  entries: z.array(z.object({ at: z.string(), actorName: nullableText, text: z.string() })).default([]),
  tickets: z
    .array(z.object({ id: z.number().int(), subject: z.string(), status: z.string(), linkedAt: z.string().optional() }))
    .default([]),
});

const fulfillmentItemSchema = z.object({
  ticketId: z.number().int(),
  subject: z.string(),
  requesterName: z.string(),
  requirement: nullableText,
  stage: stageSchema,
  expectedOn: nullableText,
  delayReason: nullableText,
  createdAt: z.string(),
  deliveredAt: nullableText,
  updatedAt: z.string(),
  overdue: z.boolean(),
});
export type FulfillmentItem = z.infer<typeof fulfillmentItemSchema>;
export const fulfillmentListSchema = z.object({
  items: z.array(fulfillmentItemSchema),
  counts: z.record(z.string(), z.number()),
  summary: z.object({
    delivered: z.number(),
    averageDeliveryDays: z.number().nullable(),
    overduePercent: z.number().nullable(),
    topDelayReasons: z.array(z.object({ reason: z.string(), label: z.string(), count: z.number() })),
  }),
});
export type FulfillmentList = z.infer<typeof fulfillmentListSchema>;

const agentMetricSchema = z.object({
  memberId: z.string(),
  name: z.string(),
  role: z.string(),
  status: z.string(),
  currentOpen: z.number(),
  publicReplies: z.number(),
  firstResponseCount: z.number(),
  averageFirstResponseHours: z.number().nullable(),
  resolutions: z.number(),
  measurableResolutions: z.number(),
  averageResolutionHours: z.number().nullable(),
  slaMet: z.number(),
  slaBreached: z.number(),
  slaCompliancePercent: z.number().nullable(),
});
export type AgentMetric = z.infer<typeof agentMetricSchema>;
export const agentMetricsSchema = z.object({
  period: z.object({ from: z.string(), to: z.string() }).passthrough(),
  agents: z.array(agentMetricSchema),
});

const trendSchema = z.object({ label: z.string(), count: z.number() });
export const companyReportSchema = z.object({
  companyId: z.string(),
  companyName: z.string(),
  period: z.object({ from: z.string(), to: z.string() }).passthrough(),
  summary: z
    .object({
      created: z.number(),
      currentOverdue: z.number(),
      resolutions: z.number(),
      slaCompliancePercent: z.number().nullable(),
      publicReplies: z.number(),
      untyped: z.number(),
      withoutAsset: z.number(),
      currentUnassigned: z.number().optional(),
      currentInProgress: z.number().optional(),
      currentOpen: z.number().optional(),
      currentPending: z.number().optional(),
    })
    .passthrough(),
  byType: z.array(trendSchema),
  byAsset: z.array(trendSchema),
  byDay: z.array(trendSchema),
  coverageNotes: z.array(z.string()).default([]),
});
export type CompanyReport = z.infer<typeof companyReportSchema>;

export const securityStatusSchema = z.object({
  enabled: z.boolean(),
  recoveryAcknowledged: z.boolean().optional(),
  challengeRequired: z.boolean().optional(),
  fresh: z.boolean(),
  role: z.string().optional(),
  policy: z.object({ requireStaffMfa: z.boolean() }).partial().optional(),
});
export type SecurityStatus = z.infer<typeof securityStatusSchema>;
export const sessionsSchema = z.object({
  sessions: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      createdAt: z.string(),
      expiresAt: z.string().optional(),
      current: z.boolean(),
    }),
  ),
});
export type DeviceSession = z.infer<typeof sessionsSchema>['sessions'][number];
export const enrollmentSchema = z.object({ totpURI: z.string(), backupCodes: z.array(z.string()) });
export const backupCodesSchema = z.object({ backupCodes: z.array(z.string()) });
export const satisfactionSchema = z.object({
  satisfaction: z
    .object({
      id: z.string(),
      score: z.number().nullish(),
      comment: z.string().nullish(),
      submittedAt: z.string().nullish(),
    })
    .passthrough()
    .nullable(),
});
export type Satisfaction = NonNullable<z.infer<typeof satisfactionSchema>['satisfaction']>;

export const availabilitySchema = z.object({
  agents: z.array(
    z.object({
      memberId: z.string(),
      name: z.string(),
      available: z.boolean(),
      capacity: z.number(),
      version: z.number(),
      openTickets: z.number(),
    }),
  ),
});
export type Availability = z.infer<typeof availabilitySchema>['agents'][number];

export const renewedLinksSchema = z.object({
  invitations: z.array(
    z.object({ name: z.string(), email: z.string(), company: z.string().optional(), url: z.string() }),
  ),
  expiresAt: z.string(),
});

export const accessRequestsSchema = z.object({
  intake: z.object({ mode: z.string() }).passthrough(),
  requests: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      email: nullableText,
      phone: nullableText,
      jobTitle: nullableText,
      companyName: nullableText,
      companyId: nullableText,
      status: z.string(),
      submittedAt: nullableText,
      decidedAt: nullableText,
      decidedByName: nullableText,
      createdAt: z.string(),
    }),
  ),
});
export type AccessRequest = z.infer<typeof accessRequestsSchema>['requests'][number];
export const decisionResultSchema = z.object({
  approved: z.number(),
  notTicket: z.number(),
  alreadyMember: z.number(),
  invitation: z.object({ name: z.string(), message: z.string(), url: z.string() }).passthrough().nullable(),
});
