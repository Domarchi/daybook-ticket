import {
  clientStatus,
  clientTicketLabel,
  conversationSchema,
  equipmentListSchema,
  isOpen,
  ownFulfillmentsSchema,
  staffStatus,
  workspaceSchema,
} from '..';

/**
 * Answers as the server gives them today (fictitious data from the disposable backend). If the app stops being
 * able to read one of these, a person would see «Daybook respondió algo inesperado».
 */
const viewer = {
  isTest: false,
  id: 'f10f4665-486f-48f5-9bf8-29aed7c3d6dc',
  name: 'Rosa Fuentes',
  email: 'rosa@example.test',
  role: 'client',
  status: 'active',
  hasAccount: true,
  customerCompanyId: '167f50a0-6d85-4be1-8111-ee8f851abe56',
  companyAccess: 'own',
  createdAt: '2026-12-07T00:12:19.237Z',
  updatedAt: '2026-12-07T00:12:19.338Z',
  phone: '+56 9 1234 5678',
  phoneConfirmedAt: null,
};
const ticket = {
  isTest: false,
  id: 1,
  subject: 'El notebook no enciende después de la actualización',
  requesterName: 'Rosa Fuentes',
  requesterEmail: 'rosa@example.test',
  requesterMemberId: viewer.id,
  customerCompanyId: viewer.customerCompanyId,
  version: 2,
  department: 'Soporte técnico',
  assignee: 'Propietaria de Prueba',
  assigneeMemberId: '4a258f92-c2a0-463f-8747-47b78f1e7b86',
  status: 'open',
  priority: 'normal',
  createdAt: '2026-12-07T00:12:19.539Z',
  updatedAt: '2026-12-07T00:12:19.627Z',
  dueAt: '2026-12-08T00:12:19.539Z',
  faultGroup: 'equipment',
  faultElement: 'computer',
  requirement: null,
  categorySource: 'bot',
  categoryConfidence: 'high',
};
const workspace = {
  workspaceId: 'daybook',
  workspaceName: 'Servicios Daybook',
  platformBackupAllowed: false,
  viewer,
  evolution: { features: {}, version: 1, available: true },
  preferences: {},
  members: [],
  companies: [{ id: viewer.customerCompanyId, name: 'Constructora Andes', createdAt: 'x', updatedAt: 'x' }],
  savedReplies: [],
  mailStatus: null,
  tickets: [ticket],
  messages: [],
  ticketPage: { items: [ticket], total: 1, nextCursor: null },
  ticketCounts: { all: 3, active: 3, unassigned: 2, inProgress: 1, resolved: 0, closed: 0, mine: 0, overdue: 0 },
  ticketDepartments: [],
  alerts: [],
  alertsPage: {
    items: [
      {
        id: 'e017349c-fad0-4261-a7fb-299090e6c4c3',
        event: 'agent_replied',
        readAt: null,
        subject: ticket.subject,
        ticketId: 1,
        createdAt: '2026-12-07T00:12:19.630Z',
        historical: false,
      },
    ],
    unreadCount: 1,
    snapshotAt: '2026-12-07T00:12:29.136Z',
    nextCursor: null,
  },
  articles: [],
  settings: {
    brandName: 'Servicios Daybook',
    tagline: '',
    agents: [],
    notificationMemberIds: [],
    departments: ['Soporte técnico', 'Facturación', 'Ventas'],
    slaHours: {},
  },
  demoLoaded: false,
};

describe('lo que responde el servidor', () => {
  it('el espacio de un cliente', () => {
    const parsed = workspaceSchema.parse(workspace);
    expect(parsed.viewer.role).toBe('client');
    expect(parsed.tickets[0].id).toBe(1);
    expect(parsed.settings.departments).toHaveLength(3);
    expect(parsed.alertsPage.unreadCount).toBe(1);
  });

  it('una conversación', () => {
    const parsed = conversationSchema.parse({
      ticket,
      nextCursor: null,
      messages: [
        {
          id: 2,
          replyToMessageId: null,
          ticketId: 1,
          author: 'Rosa Fuentes',
          authorMemberId: viewer.id,
          authorRole: 'client',
          body: 'Me pide permisos al abrir la carpeta compartida.',
          bodyFormat: 'markdown',
          kind: 'request',
          createdAt: '2026-12-07T00:12:19.571Z',
          attachments: [],
          quote: null,
          mentions: [],
        },
      ],
    });
    expect(parsed.messages[0].kind).toBe('request');
  });

  it('los requerimientos y los equipos de la persona', () => {
    const fulfillments = ownFulfillmentsSchema.parse({
      today: '2026-12-06',
      items: [
        {
          ticketId: 3,
          subject: 'Monitor adicional',
          requirement: 'equipment',
          stage: 'requested',
          expectedOn: null,
          delayReason: null,
          delayNote: null,
          updatedAt: '2026-12-07T00:12:19.594Z',
          overdue: false,
        },
      ],
    });
    expect(fulfillments.items[0].stage).toBe('requested');
    const equipment = equipmentListSchema.parse({
      equipment: [
        {
          id: 'cc9a08af-054a-4b9c-8831-b16827c908e4',
          assetTag: 'NB-0231',
          name: 'Computador NB-0231',
          category: 'Computador',
          serial: 'PF3X9K21',
          model: 'Lenovo ThinkPad T14',
          companyName: 'Constructora Andes',
        },
      ],
    });
    expect(equipment.equipment[0].assetTag).toBe('NB-0231');
  });

  it('rechaza un estado que la app no conoce en vez de inventar uno', () => {
    expect(workspaceSchema.safeParse({ ...workspace, tickets: [{ ...ticket, status: 'archived' }] }).success).toBe(
      false,
    );
  });
});

describe('estados en palabras', () => {
  const parsed = workspaceSchema.parse(workspace).tickets[0];
  it('el cliente nunca lee quién tiene el ticket dentro del equipo', () => {
    expect(clientStatus(parsed)).toEqual({ label: 'En revisión', tone: 'info' });
    expect(clientStatus({ status: 'open', assigneeMemberId: null })).toEqual({ label: 'Recibido', tone: 'warning' });
    expect(clientStatus({ status: 'resolved', assigneeMemberId: 'x' }).label).toBe('Solucionado');
    expect(clientStatus({ status: 'closed', assigneeMemberId: 'x' }).label).toBe('Cerrado');
  });
  it('el equipo sí ve si está asignado', () => {
    expect(staffStatus({ status: 'open', assigneeMemberId: null }).label).toBe('Sin asignar');
    expect(staffStatus(parsed).label).toBe('En proceso');
  });
  it('en curso incluye los tickets antiguos «pending»', () => {
    expect(isOpen({ status: 'pending' })).toBe(true);
    expect(isOpen({ status: 'resolved' })).toBe(false);
  });
  it('la etiqueta para lectores de pantalla es una frase completa', () => {
    expect(clientTicketLabel(parsed, new Date('2026-12-07T00:32:19.627Z'))).toBe(
      'Ticket 0001: El notebook no enciende después de la actualización. En revisión. Actualizado hace 20 min.',
    );
  });
});
