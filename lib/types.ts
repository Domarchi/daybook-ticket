import type { TicketStatus } from './ticket-status';
export type { TicketStatus };
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type MessageKind = 'request' | 'reply' | 'note';
export type MemberRole = 'owner' | 'admin' | 'agent' | 'client';
export type MemberStatus = 'invited' | 'active' | 'revoked';
export type CompanyAccess = 'own' | 'manager';
/** F1 (migration 0023): a user's category. Staff only: never part of `Member`, see `StaffMember`. */
export type UserTier = 'low' | 'normal' | 'high';
/** F2 (migration 0024): where a ticket's priority came from. Team only: never sent to a client. */
export type PrioritySource = 'default' | 'tier' | 'manual';
export interface Member {
  isTest?: boolean;
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  hasAccount: boolean;
  customerCompanyId: string | null;
  companyAccess: CompanyAccess;
  createdAt: string;
  updatedAt: string;
  /** Only in the admin's member list, for a pending invitation: when its current link stops working (Fase 7). */
  invitationExpiresAt?: string | null;
  /** A client's contact phone (+56 9 XXXX XXXX, migration 0019). Seen by the team and by the person, never by other clients. */
  phone?: string | null;
  /** When the person confirmed that phone at sign-in. Null until then: the portal asks for it. */
  phoneConfirmedAt?: string | null;
  /** F1: a user's job title (free text) and area (memberAreas.id). The person sees their own; the team sees all. */
  jobTitle?: string | null;
  areaId?: string | null;
}
/**
 * The administration's view of a person (lib/access.ts `staffMember`): adds the category, which no agent nor client receives
 * (`publicMember` leaves it out, and the key-walk test in scripts/mobile-member-confidentiality.test.ts checks it).
 */
export interface StaffMember extends Member {
  userTier: UserTier;
}
/** F1: an area of the workspace's catalog (memberAreas). A client receives only their own, as `{ id, name }`. */
export interface MemberArea {
  id: string;
  name: string;
  archived?: boolean;
  version?: number;
  createdAt?: string;
  updatedAt?: string;
}
export interface MailStatus {
  configured: boolean;
  sender: string | null;
  counts: Record<string, number>;
  lastError?: string;
  deliveryCounts?: Record<string, number>;
  webhookConfigured?: boolean;
}
export interface Ticket {
  isTest?: boolean;
  id: number;
  subject: string;
  requesterName: string;
  requesterEmail: string;
  requesterMemberId: string | null;
  customerCompanyId: string | null;
  version: number;
  department: string;
  assignee: string;
  assigneeMemberId: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  createdAt: string;
  updatedAt: string;
  dueAt: string;
  slaPolicySnapshot?: string | null;
  slaStartedAt?: string | null;
  /** Classification (migration 0015); null on tickets created before it. See lib/ticket-category-model.ts. */
  faultGroup?: string | null;
  faultElement?: string | null;
  requirement?: string | null;
  categorySource?: string | null;
  categoryConfidence?: string | null;
  /**
   * F2 (migration 0024), in the team's answers only (lib/server.ts ticketKeysFor): where the priority came from, and the
   * requester's job title and area when the ticket was created. A client never receives them.
   */
  prioritySource?: PrioritySource;
  requesterJobTitle?: string | null;
  requesterAreaId?: string | null;
  requesterAreaName?: string | null;
  /** F2: the requester's category when the ticket was created. Owner and admin only: never an agent nor a client. */
  requesterTier?: UserTier | null;
}
export interface MessageQuote {
  id: number;
  author: string;
  body: string;
  kind: MessageKind;
  createdAt: string;
}
export interface Message {
  replyToMessageId?: number | null;
  quote?: MessageQuote | null;
  mentions?: { id: string; name: string }[];
  id: number;
  ticketId: number;
  author: string;
  authorMemberId: string | null;
  authorRole: MemberRole | null;
  body: string;
  bodyFormat?: 'plain' | 'markdown';
  kind: MessageKind;
  createdAt: string;
  attachments: Attachment[];
}
export interface CustomerCompany {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}
export interface SavedReply {
  id: string;
  title: string;
  category: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}
export interface TicketEvent {
  id: string;
  ticketId: number;
  actorMemberId: string | null;
  actorName: string;
  action: string;
  beforeValue: string | null;
  afterValue: string | null;
  createdAt: string;
}
export interface Attachment {
  id: string;
  name: string;
  size: number;
  contentType: string;
}
export interface TicketAlert {
  id: string;
  event:
    | 'ticket_created'
    | 'agent_replied'
    | 'client_replied'
    | 'reminder'
    | 'escalation'
    | 'satisfaction_requested'
    | 'member_mentioned'
    | 'ticket_followed_update'
    | 'ticket_assigned';
  ticketId: number;
  subject: string;
  createdAt: string;
  readAt: string | null;
  /** Imported history has no known read state and does not increase the badge. */
  historical: boolean;
}
export interface AlertsPage {
  items: TicketAlert[];
  unreadCount: number;
  nextCursor: string | null;
  snapshotAt: string;
}
export interface Article {
  id: number;
  title: string;
  category: string;
  body: string;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface Settings {
  brandName: string;
  tagline: string;
  agents: string[];
  notificationMemberIds: string[];
  departments: string[];
  slaHours: Record<TicketPriority, number>;
  /** Hourly job renews expired invitation links and emails a reminder (up to 3). Off unless an admin turns it on. */
  invitationReminders: boolean;
  /** Marca por empresa: the workspace's own colour (lib/brand-theme.ts). No colour means Daybook's palette. */
  brand: BrandSettings;
}
export interface BrandSettings {
  color: string | null;
  /** `daybook`: the family look. `corporate`: the company's own bar, a light menu and straight shapes. */
  style: 'daybook' | 'corporate';
  /** Corporate only: the top bar in the page's neutral surface or filled with the company's colour. */
  bar: 'neutral' | 'brand';
  /** Corporate only: show «Con tecnología de Daybook Ticket» in the footers. */
  credit: boolean;
  /** The company's logo, when it uploaded one (the picture is in `workspaceLogos`; lib/brand-logo.ts). */
  logo: BrandLogo | null;
  /** Corporate only, with a logo: write the company's name next to it (a wide logo usually says it already). */
  showName: boolean;
  /**
   * Corporate only: show the company's identity on the sign-in page of its own address, before anyone signs in.
   * Off by default, because it tells a visitor without an account that the workspace exists and whose it is.
   */
  login: boolean;
}
/** What the brand keeps of its logo: the hash names the picture (and its address) and the size reserves its place. */
export interface BrandLogo {
  hash: string;
  width: number;
  height: number;
}
export interface Workspace {
  workspaceId?: string;
  /** The workspace's own name (organizations.name), shown instead of a fixed company name. */
  workspaceName?: string;
  platformBackupAllowed?: boolean;
  evolution?: { features: import('./evolution-feature-model').EvolutionFeatures; version: number; available: boolean };
  preferences?: { theme: 'system' | 'light' | 'dark' };
  viewer: Member | null;
  /** The team's directory (with each user's category); always empty for a client. */
  members: StaffMember[];
  /** F1: the area catalog for the team; for a client, only their own area (or none). */
  areas?: MemberArea[];
  mailStatus: MailStatus | null;
  tickets: Ticket[];
  messages: Message[];
  alerts: TicketAlert[];
  alertsPage?: AlertsPage;
  articles: Article[];
  companies: CustomerCompany[];
  savedReplies: SavedReply[];
  settings: Settings;
  demoLoaded: boolean;
  ticketCounts?: import('./ticket-search').TicketCounts;
  ticketDepartments?: import('./ticket-search').TicketDepartmentCount[];
  ticketPage?: import('./ticket-search').TicketPage;
  /** Team only (lib/ticket-feed.ts): the Resumen's «Prioridad alta». A client's feed never carries it. */
  elevatedTickets?: import('./ticket-search').ElevatedTickets;
}
export const DEFAULT_SETTINGS: Settings = {
  brandName: 'Daybook Ticket',
  tagline: '',
  agents: ['Yo'],
  notificationMemberIds: [],
  departments: ['Soporte técnico', 'Facturación', 'Ventas'],
  slaHours: { urgent: 4, high: 8, normal: 24, low: 72 },
  invitationReminders: false,
  brand: { color: null, style: 'daybook', bar: 'neutral', credit: false, logo: null, showName: true, login: false },
};
