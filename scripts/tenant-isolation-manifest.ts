/**
 * F0 — Manifiesto versionado de aislamiento entre workspaces (ver docs/AISLAMIENTO.md).
 *
 * Cada `app/api/**\/route.ts` tiene aquí exactamente una entrada, con la clave relativa a `app/api`.
 * - `workspace`: datos de un workspace. Debe estar en `lib/workspace-route-registry.ts` (o tener `ownUrl`, si su
 *   propia URL ya lleva `[workspaceId]`) y nombrar los casos de `scripts/check-tenant-isolation-database.mjs`
 *   que la cubren, o un motivo `pending` explícito mientras no los tenga.
 * - `public`, `tenant-key`, `platform-operator`, `control-signed`, `other`: fuera del despacho por workspace, con
 *   justificación. `tenant-key` es una credencial de un solo workspace (no pública): su clave fija el ownerId.
 * `scripts/tenant-isolation.test.ts` falla si una ruta queda sin clasificar, sobra una entrada o falta un caso.
 */

/** `tenant-key`: sin sesión, autenticada por una credencial propia de un solo workspace, que fija su ownerId. */
export const TENANT_ROUTE_CLASSES = [
  'workspace',
  'public',
  'tenant-key',
  'platform-operator',
  'control-signed',
  'other',
] as const;
export type TenantRouteClass = (typeof TENANT_ROUTE_CLASSES)[number];
export interface TenantRouteEntry {
  class: TenantRouteClass;
  /** Casos `isolationCase('…')` de la prueba de base de datos que ejercitan las funciones que usa esta ruta. */
  cases?: string[];
  /** Motivo por el que una ruta por workspace todavía no tiene caso propio. */
  pending?: string;
  /** Para rutas fuera del registro: por qué no exponen datos de un workspace a otro. */
  justification?: string;
  /** La ruta vive bajo `workspaces/[workspaceId]/…`: su URL elige el workspace y no necesita el registro. */
  ownUrl?: boolean;
}

export const ISOLATION_DATABASE_CHECK = 'check-tenant-isolation-database.mjs';

/** Casos de la prueba de base que no dependen de una ruta concreta. */
export const ROUTE_INDEPENDENT_CASES = [
  'workspace-url-membership',
  'access-rule-equivalence',
  'owner-unique-invariant',
  'owner-role-scope',
  'canary-reads',
  'other-workspace-unchanged',
];

/**
 * F0b canario: lecturas de lib que el caso `canary-reads` ejecuta como cada actor de A (owner, admin, agente, cliente
 * own y cliente manager), en el mismo orden en que el caso las declara con `canary('nombre', …)`. Ninguna puede
 * devolver el marcador, el ownerId, la organización ni los ids de B; donde aplica, deben devolver el marcador de A.
 */
export const CANARY_READS: readonly string[] = [
  // Tickets, búsqueda, conteos, conversación y el resumen del escritorio.
  'getTicketPage',
  'getTicketCounts',
  'getElevatedTickets',
  'getTicketDepartments',
  'getTicketFeed',
  'getContactPage',
  'getTicket',
  'getConversationPage',
  'getMessageContext',
  'searchTicketMessages',
  'getTicketFiles',
  'getTicketFollowers',
  'getAlertsPage',
  'readTicketPresence',
  'readPublicTicketProgress',
  'ticketEvents',
  'ticketMailDelivery',
  'getTicketSatisfaction',
  // Organización del trabajo.
  'readTicketOrganization',
  'readOrganizationCatalog',
  'listTicketTasks',
  'savedTicketViews',
  'listTicketRelations',
  'getSavedReplies',
  // Empresas, miembros y equipo.
  'getCustomerCompanies',
  'getCustomerCompany',
  'getMember',
  'listWorkspaceMembers',
  'listMemberAreas',
  // F2: la instantánea del solicitante con la que nace un ticket.
  'lockRequesterSnapshot',
  'notificationRecipients',
  'listAssignmentRules',
  'listAgentAvailability',
  // Métricas e informes.
  'getAgentMetrics',
  'getMonthlyMetrics',
  'getCompanyOperationalReport',
  'listMonthlyReports',
  'getMonthlyReport',
  // Conocimiento y artículos.
  'listKnowledge',
  'getKnowledge',
  'knowledgeWorkspaceArticles',
  'listLegacyKnowledge',
  'getLegacyKnowledge',
  // Equipos.
  'listEquipment',
  'equipmentHistory',
  'listOwnEquipment',
  'listTicketEquipment',
  // Exportación, comunicados y lecturas del Centro de control.
  'createBusinessExport',
  'portalNotices',
  'listCampaigns',
  'previewCampaign',
  'listControlAccounts',
  'listControlJobs',
  'listInvitationAccounts',
  // Automatización.
  'getAutomationSettings',
  'listAutomationRules',
  'listAutomationRuleVersions',
  'listTaskTemplates',
  'listAutomationExecutions',
  // Requerimientos y satisfacción.
  'readFulfillment',
  'listFulfillments',
  'listOwnFulfillments',
  'getSatisfactionReport',
  // Contexto de servicio y políticas.
  'listServiceContext',
  'readTicketServiceContext',
  'assetTicketHistory',
  'getServiceReminderConfig',
  'listServiceReminders',
  'listServicePolicies',
  'getServicePolicy',
  'getEscalationPolicy',
  // Seguridad, solicitudes de acceso y clasificación.
  'listSecurityAudit',
  'getSecurityHealth',
  'readAccessRequests',
  'previewUnclassified',
  // Correo, avisos, configuración y marca (por ownerId).
  'getMailStatus',
  'listNotifications',
  'getNotificationConfig',
  'getReminderHealth',
  'getEvolutionFeatures',
  'getSettings',
  'workspaceDeliveryContext',
  'workspaceBrandByOwner',
  'readLogo',
  'getPushSubscriptionStatus',
  // Bita.
  'readDeskSummary',
  'readSuggestions',
  'readRecap',
];

/**
 * F0b canario de agregados. El texto no basta: un conteo, una suma o una lista de departamentos inflada por B no lleva
 * el marcador de B. Estas lecturas se comparan además por VALOR EXACTO (`exact:` en el caso) con lo esperado solo con
 * datos de A, calculado ANTES de la lectura con SQL propio filtrado por el "ownerId" de A y, para tickets, por el
 * alcance del actor con canAccessTicket (la regla en TypeScript que access-rule-equivalence iguala al SQL); nunca con
 * la función de lib bajo prueba. Para que B se note en esos valores, sus tickets tienen un departamento propio con su
 * marcador, estados (solucionado, cerrado), prioridades y un responsable que A no tiene; y el caso siembra filas de B
 * que apuntan a ids de A (ticket pedido por A.own1 en la empresa 1 de A y asignado al agente de A, resolución atribuida
 * al agente y a la empresa de A, informe mensual archivado en la empresa de A, alerta dirigida al agente de A), porque
 * varios agregados filtran también por empresa, responsable, solicitante o destinatario de A.
 * Las de una sola fila por "ownerId" detectan la falta del filtro solo si la primera fila que devuelve la tabla sin
 * filtro no es la de A. Qué fila ajena va antes que la de A:
 * - getAutomationSettings, getEscalationPolicy, getEvolutionFeatures y getServiceReminderConfig: la de B, porque
 *   seedConfig y plant siembran B antes que A.
 * - getNotificationConfig: la del señuelo (DECOY en el check), sembrada antes de seed(A). La fila de A la crea
 *   getTicketFeed en ticket-search-and-counts, mucho antes del canario, así que sembrar B en seedConfig no la precedería.
 * - workspaceDeliveryContext y workspaceBrandByOwner: la organización del señuelo, también sembrada antes de seed(A),
 *   porque la de A se inserta antes que la de B. El señuelo tiene además perfil y settings (las tablas de sus LEFT JOIN)
 *   e ids que se ordenan antes que los de A, por si el plan sin filtro recorre primero la otra tabla o une por clave.
 * En todos los casos depende del orden físico de la tabla (o del plan), que Postgres no garantiza: en una base
 * desechable sin borrados previos la fila sembrada antes queda primera, pero no es una garantía. El señuelo y B están en
 * `forbidden`, y además se compara el valor exacto.
 * Clave: lectura. Valor: qué se compara y cómo se calcula lo esperado.
 */
export const CANARY_EXACT_READS: Record<string, string> = {
  getTicketPage:
    'total e ids: tickets con "ownerId" de A filtrados por canAccessTicket del actor; y lo mismo con queue=open&priority=elevated (activos con prioridad actual high o urgent), el enlace de «Prioridad alta». F2 r2 (m-1): además, por ticket, el valor de prioritySource y de la instantánea del solicitante según el rol (SQL propio).',
  getTicketCounts:
    'Los trece contadores (all, active, unassigned, inProgress, resolved, closed, mine, overdue, elevated y los cuatro «míos»: mineInProgress, mineResolved, mineOverdue, mineElevated) sobre los tickets de A visibles para el actor. Además, cada tarjeta del Resumen es igual al total de su lista (getTicketPage) para cada actor, con y sin agent=<actor>.',
  getElevatedTickets:
    'ids en orden, en sus dos lecturas: sin opciones (todo el alcance) y con { mine: true } (solo los asignados al actor). Lo esperado: los tickets de A visibles para el actor (y, en mine, con assigneeMemberId del actor), activos, con prioridad high o urgent, por dueAt ascendente (sin plazo al final) e id, máximo cinco. Los clientes reciben 403. F2 r2 (m-1): además, por ticket de cada lista, el valor de prioritySource y de la instantánea del solicitante según el rol.',
  getTicketDepartments: 'Departamento y total por departamento de los tickets de A visibles para el actor.',
  getTicketFeed:
    'ids, total, contadores y departamentos como arriba, las alertas (ids y unreadCount) como getAlertsPage y elevatedTickets con sus dos listas (all y mine, ids en orden) como getElevatedTickets; el feed de un cliente no trae elevatedTickets. F2 r2 (m-1): además, por ticket del feed y de sus dos listas, el valor de prioritySource y de la instantánea del solicitante según el rol.',
  getContactPage:
    'total de solicitantes y, por correo, cuántos tickets y cuántos activos tiene entre los tickets de A visibles para el equipo.',
  getAlertsPage:
    'ids y unreadCount: mailOutbox de A dirigido al actor, sobre un ticket que canAccessTicket le deja ver, no leído y posterior a alertsActivatedAt de A.',
  getAgentMetrics:
    'Por integrante del equipo de A: currentOpen, publicReplies, resolutions, slaMet y slaBreached; y unattributedResolutions e historicalResolvedWithoutMeasurement, con SQL sobre tickets, messages y ticketSlaOutcomes de A en el período.',
  getMonthlyMetrics:
    'F6, por cada mes del rango (el anterior y el actual): created, resolutions, slaMet, slaBreached y unattributedResolutions con SQL sobre tickets y ticketSlaOutcomes de A, y por integrante del equipo de A publicReplies, resolutions, slaMet, slaBreached y activeDays (días de Santiago distintos con respuesta o nota en messages y cambio de estado en ticketEvents de A, agrupados en TypeScript con metricsDate); y historicalResolvedWithoutMeasurement. El agente de A recibe solo su propia fila (scope self): sus resoluciones y su SLA, sin created ni unattributedResolutions, y la cobertura de los tickets asignados a él. B siembra una resolución, una respuesta y un cambio de estado atribuidos al agente de A, los dos últimos sobre un ticket de A y en otro día. F2: además loweredPriority por mes (resoluciones de A con initialPriority mayor que finalPriority; null para una persona): A siembra una bajada high → normal y B una urgent → low atribuida al agente y a la empresa de A.',
  getCompanyOperationalReport:
    'created, currentUnassigned, currentInProgress, currentOverdue, unknownResolved, resolutions y publicReplies de los tickets de A de su empresa 1 en el período.',
  listMonthlyReports: 'ids de companyMonthlyReports de A en su empresa 1.',
  getMonthlyReport:
    'Los mismos contadores que el informe operativo, para el mes del informe (monthlyReportPeriod), sobre lo que había al guardarlo.',
  createBusinessExport:
    'Filas por tabla de BUSINESS_EXPORT_TABLES (count por "ownerId" de A, adjuntos solo attached) y los ids de archivos, contados antes de exportar.',
  previewCampaign:
    'audience, mail y portal (integrantes activos de A con cuenta, sin prueba) e ids de todas las empresas de A.',
  listFulfillments: 'counts.all e ids de los ticketFulfillment de A.',
  getSatisfactionReport:
    'invitations, responses y averageScore de ticketSatisfaction de A en el período, y los ids de resolutor y empresa agrupados.',
  previewUnclassified: 'total e ids de los tickets de A sin "categorySource".',
  getMailStatus: 'Conteo de mailOutbox de A por estado (los estados con al menos uno).',
  listNotifications: 'ids de todas las filas de mailOutbox de A (menos de 50, el tope de la lista).',
  getSecurityHealth: 'Conteos por estado de mailOutbox y de inboundMailJobs de A.',
  readDeskSummary:
    'activos, sin_asignar, en_proceso y vencidos de los tickets abiertos (ni solucionados ni cerrados) de A visibles para el actor.',
  // I-5 (revisión F0b r1): configuration seeded in A and B with different values (seedConfig, crossConfig).
  getAutomationSettings:
    'enabled, activatedAt, version y updatedAt de la fila de automationSettings de A (versión 3; la de B es 7). Además, el control positivo: el marcador de A en automationJobHealth.',
  listServicePolicies:
    'ids de las servicePolicies de A y el id de su política por defecto; B tiene la suya por defecto y otra para la empresa 1 de A.',
  getServicePolicy:
    'Para la empresa 1 de A: id null, override false y sourceScopeKey default (hereda la política por defecto de A). B tiene una política exacta para esa misma empresa de A: si se colara, la respuesta traería su id.',
  getEscalationPolicy:
    'enabled, minutos, destinatarios (el admin de A), activatedAt y versión de la fila de escalationSettings de A; la de B tiene otros minutos, versión y su propio admin.',
  getEvolutionFeatures: 'version de evolutionFeatures de A (1); B tiene las mismas funciones con versión 2.',
  getServiceReminderConfig:
    'enabled, activatedAt, version y updatedAt de la fila de serviceContextNotificationSettings de A (versión aleatoria), sembrada B antes que A (B tiene versión 7). Además, el control positivo: el marcador de A en serviceContextJobHealth.',
  getNotificationConfig:
    'ownerId de la configuración devuelta: debe ser el de A. La fila del señuelo, sembrada antes de seed(A), precede a la de A (creada en ticket-search-and-counts).',
  workspaceDeliveryContext:
    'workspaceId: el id de la organización de A, leído de organizations por su "ownerId". La organización del señuelo, con perfil, se inserta antes que la de A.',
  workspaceBrandByOwner:
    'workspaceId: el id de la organización de A, leído de organizations por su "ownerId". La organización del señuelo, con settings, se inserta antes que la de A.',
  getPushSubscriptionStatus:
    'subscriptionId de cada persona de A en dos endpoints: en el propio, el id de su suscripción en A (control positivo); en el otro, null, aunque B tiene ahí una suscripción a nombre de esa persona de A.',
  // F1: las dos lecturas nuevas de personas y áreas.
  listWorkspaceMembers:
    'F1: ids en orden y, por persona, userTier, jobTitle y areaId de los members de A (SQL propio por el "ownerId" de A) para el equipo; [] para los clientes, sin la clave userTier en ningún nivel. B tiene una persona con su marcador en el cargo y su área.',
  listMemberAreas:
    'F1: ids en orden (archivadas al final) de memberAreas de A para el equipo; para un cliente solo su propia área como { id, name } (own1 tiene la de A; manager1 ninguna, []). B tiene un área con su marcador.',
  // F2: la proyección por rol del detalle y la lectura nueva de la creación.
  getConversationPage:
    'F2: las columnas de 0024 del ticket own1 de A (prioritySource, requesterTier, requesterJobTitle, requesterAreaId y requesterAreaName, con el marcador y el área de A sembrados por plant), leídas con SQL propio por el "ownerId" de A: las cinco para owner y admin, todas menos requesterTier para el agente y ninguna para un cliente (la clave ausente, no null). El ticket own1 de B lleva su marcador y su área en esas columnas.',
  lockRequesterSnapshot:
    'F2: la categoría, el cargo, el área y el nombre del área de own1 de A (members unido a memberAreas por el "ownerId" de A, SQL propio) y, para own1 de B pedido con el ownerId de A, la instantánea vacía (todo null): un id de otro workspace se lee como «sin solicitante». Solo owner y admin: es interna y lleva la categoría.',
};

const TICKET_RECORD =
  'Lee un ticket de A por id, o lo que cuelga de él: no hay suma ni conteo que B pueda inflar sin traer una fila suya, y cada fila de B lleva su marcador o un id de B que el canario prohíbe.';
const ROW_LIST =
  'Devuelve filas completas, no sumas: cada fila de B que se colara trae su marcador en el nombre o el texto, o un id de B que el canario prohíbe.';
const ONE_ROW_CONFIG =
  'Una sola fila por el "ownerId" del actor (clave primaria), sin sumas. El canario siembra esa fila en B, con su marcador, ANTES que la de A (seedConfig), y exige el marcador de A (control positivo): sin el filtro, la lectura tomaría la primera fila de la tabla, la de B o la de otro workspace, y fallaría. No lo detectaría solo si la fila de A quedara primera en la tabla, lo que el orden de la siembra evita en la base desechable pero no garantiza.';
const SEEDED_ROWS =
  'Devuelve filas completas. El canario siembra una fila con marcador en A (control positivo) y otra en B; y, donde la lectura tiene un segundo filtro (regla, organización, destinatario), la de B apunta al id de A, así que solo el "ownerId" la deja fuera (seedConfig, crossConfig).';
const textOnly = (reason: string, names: string[]) => names.map(name => [name, reason] as const);

/** F0b: lecturas del canario que solo se comprueban por texto, con su motivo. */
export const CANARY_TEXT_ONLY_READS: Record<string, string> = Object.fromEntries([
  ...textOnly(TICKET_RECORD, [
    'getTicket',
    'getMessageContext',
    'searchTicketMessages',
    'getTicketFiles',
    'getTicketFollowers',
    'readTicketPresence',
    'readPublicTicketProgress',
    'ticketEvents',
    'ticketMailDelivery',
    'getTicketSatisfaction',
    'readTicketOrganization',
    'listTicketTasks',
    'listTicketRelations',
    'listTicketEquipment',
    'equipmentHistory',
    'readFulfillment',
    'readTicketServiceContext',
    'assetTicketHistory',
    'readSuggestions',
    'readRecap',
  ]),
  ...textOnly(ROW_LIST, [
    'readOrganizationCatalog',
    'savedTicketViews',
    'getSavedReplies',
    'getCustomerCompanies',
    'getCustomerCompany',
    'getMember',
    'notificationRecipients',
    'listAssignmentRules',
    'listAgentAvailability',
    'listKnowledge',
    'getKnowledge',
    'knowledgeWorkspaceArticles',
    'listLegacyKnowledge',
    'getLegacyKnowledge',
    'listEquipment',
    'listOwnEquipment',
    'portalNotices',
    'listCampaigns',
    'listControlAccounts',
    'listInvitationAccounts',
    'listOwnFulfillments',
    'listServiceContext',
    'listSecurityAudit',
  ]),
  ...textOnly(ONE_ROW_CONFIG, ['getReminderHealth', 'getSettings', 'readLogo']),
  ...textOnly(SEEDED_ROWS, [
    'listAutomationRules',
    'listAutomationRuleVersions',
    'listTaskTemplates',
    'listAutomationExecutions',
    'listServiceReminders',
    'readAccessRequests',
  ]),
  [
    'listControlJobs',
    'Solo entrega frases («N correos en cola») y estados de trabajos sin filas de la prueba; el conteo de mailOutbox de A por estado, de donde sale esa cola, se compara exacto en getMailStatus y getSecurityHealth.',
  ],
]);

/** Lecturas de lib que el canario no ejecuta, con su motivo. */
export const CANARY_EXCLUDED: Record<string, string> = {
  getTicketFeedVersion:
    'Devuelve un hash opaco: el marcador de B no puede aparecer. Su alcance (alertScope y ticketReadScope) sí se ejercita con getAlertsPage y getTicketPage.',
  downloadAttachment:
    'Devuelve un Response con flujo de bytes, no JSON; la descarga con ids de B la cubre attachments-by-id sin leer almacenamiento.',
  previewAttachment:
    'Devuelve un Response con flujo de bytes, no JSON; la vista previa con ids de B la cubre attachments-by-id.',
  workspaceOnboarding:
    'Lee la identidad global (authUser, securityProfiles) además de metadatos de configuración; los actores de la prueba no tienen authUser.',
  listPlatformWorkspaces:
    'Operador de plataforma: por diseño recorre todos los workspaces (requireOperator con MFA) y no tiene actor de A; la denegación sin membresía la cubre workspace-url-membership.',
  listIdentityWorkspaces:
    'Recibe un Request con sesión Better Auth y lista los workspaces de la identidad global; no hay sesión en esta prueba.',
  getSecurityStatus:
    'Estado MFA de la identidad global por userId (authUser y securityProfiles), que los actores de la prueba no tienen.',
  readIdentitySecurity:
    'Seguridad de la identidad global por userId, sin ownerId; los actores de la prueba no tienen authUser.',
  listOwnSessions: 'Sesiones Better Auth (authSession) por userId de la identidad global, sin ownerId.',
  getUserPreferences: 'Preferencias de la identidad global (userPreferences) por userId, sin ownerId.',
  listContractDocuments:
    'Requiere un contrato de servicio con adjuntos de contrato en almacenamiento privado; su 404 filtra por ownerId.',
  listDraftAttachments: 'Requiere una reserva de adjunto en curso (borrador) con almacenamiento privado.',
  getAutomaticBackupStatus:
    'Respaldo de plataforma: solo el workspace daybook con assertPlatformBackupAccess; pendiente en la prueba 10.',
  downloadAutomaticBackup:
    'Respaldo de plataforma: solo el workspace daybook con assertPlatformBackupAccess; pendiente en la prueba 10.',
  getEffectiveServicePolicy:
    'Corre dentro de la transacción de creación del ticket con horas SLA ya resueltas; devuelve horas y calendario, sin textos.',
  readCommercialWorkspace:
    'Perfil comercial por workspaceId, no por actor; su uso en el acceso por URL lo cubre workspace-url-membership.',
  readCompanyReport:
    'Bita, limitada a ASSISTANT_WORKSPACE; reutiliza el agregado de getCompanyOperationalReport, que sí está en el canario.',
  findIntakeByKeyHash:
    'Clase tenant-key: la clave del formulario fija el workspace; su caso «la clave de A solo devuelve A» sigue pendiente en F0b.',
  readInvitation:
    'Busca una invitación por hash de token, sin actor; la aceptación cruzada se prueba en check-commercial-workspaces.',
  inboundMailHealth:
    'NO CUBIERTA (I-5, revisión F0b r1): lee inboundMailJobs por "ownerId" y entorno, y la prueba no siembra trabajos de correo entrante en ningún workspace; en A y en B devolvería vacío, así que no podría ver una fuga. El conteo de inboundMailJobs por estado se compara exacto en getSecurityHealth, también vacío. Pendiente en F0c.',
};

const PENDING_FEATURE =
  'Depende de una función de evolución activa y de sus filas propias; falta sembrarlas en la prueba de dos workspaces.';
const PENDING_TICKET_CHILD =
  'Llama a su propia función de lib, que ningún caso ejecuta; que getTicket y lockTicket estén cubiertos no basta, porque cada función acota el ticket por su cuenta. Falta un caso con un ticket de B.';
const PENDING_TICKET_CHILD_BODY =
  'Llama a su propia función de lib, que ningún caso ejecuta, y además recibe un segundo id en el cuerpo (etiquetas o tipo, equipos o contratos, plantilla, o responsable de la tarea) que no se prueba con ids de B.';
const PENDING_ADMIN =
  'Escritura administrativa con efectos (invitaciones, correo, seguridad); falta un caso que la ejecute con ids del otro workspace.';
const PENDING_STORAGE =
  'Necesita almacenamiento privado o subida en curso; la descarga y vista previa ya están cubiertas por attachments-by-id.';
const PENDING_CLIENT =
  'Ruta de cliente activo (equipos propios, entregas, teléfono); falta un caso con dos clientes de workspaces distintos.';

const workspace = (cases: string[]): TenantRouteEntry => ({ class: 'workspace', cases });
const pending = (reason: string): TenantRouteEntry => ({ class: 'workspace', pending: reason });
/** Cubierta en parte: los casos ejercitan lib, pero la ruta valida por su cuenta lo que dice `reason`. */
const partial = (cases: string[], reason: string): TenantRouteEntry => ({ class: 'workspace', cases, pending: reason });

export const TENANT_ISOLATION_MANIFEST: Record<string, TenantRouteEntry> = {
  // — Tickets —
  tickets: partial(
    ['staff-sees-own-workspace-only', 'client-own-scope', 'client-manager-scope', 'client-without-company'],
    'Solo GET (lista). El POST valida requesterMemberId, assigneeMemberId y attachmentIds dentro de la propia ruta (app/api/tickets/route.ts) y no se ejecuta en ningún caso; necesita el arnés HTTP de F0b.',
  ),
  'tickets/search': workspace(['ticket-search-and-counts', 'client-own-scope', 'client-manager-scope']),
  'tickets/updates': workspace(['ticket-search-and-counts']),
  'tickets/contacts': workspace(['ticket-search-and-counts']),
  'tickets/classify': pending(PENDING_FEATURE),
  'tickets/[id]': workspace([
    'ticket-mutation-gate',
    'ticket-patch-foreign-ids',
    'tickets-by-id',
    'live-membership-change',
  ]),
  'tickets/[id]/claim': workspace(['ticket-mutation-gate']),
  'tickets/[id]/conversation': workspace(['messages-and-conversation']),
  'tickets/[id]/events': workspace(['ticket-mutation-gate']),
  'tickets/[id]/mail-delivery': workspace(['ticket-mutation-gate']),
  'tickets/[id]/messages': partial(
    ['ticket-mutation-gate'],
    'Solo la puerta del ticket (lockTicket). La ruta valida replyToMessageId, mentionMemberIds y attachmentIds por su cuenta (app/api/tickets/[id]/messages/route.ts) y eso no se ejecuta con ids de B; necesita el arnés HTTP de F0b.',
  ),
  'tickets/[id]/messages/[messageId]': workspace(['messages-and-conversation']),
  'tickets/[id]/messages/search': workspace(['messages-and-conversation']),
  'tickets/[id]/files': workspace(['attachments-by-id']),
  'tickets/[id]/presence': workspace(['presence']),
  'tickets/[id]/satisfaction': workspace(['ticket-mutation-gate']),
  'tickets/[id]/followers': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/progress': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/organization': pending(PENDING_TICKET_CHILD_BODY),
  'tickets/[id]/relations': pending(
    'Valida el par de tickets con su propio authorizedPair (lib/ticket-relations.ts), no con getTicket ni lockTicket, y recibe un segundo id en el cuerpo (targetTicketId, o el id de la relación) que no se prueba con ids de B.',
  ),
  'tickets/[id]/service-context': pending(PENDING_TICKET_CHILD_BODY),
  'tickets/[id]/task-templates': pending(PENDING_TICKET_CHILD_BODY),
  'tickets/[id]/tasks': pending(PENDING_TICKET_CHILD_BODY),
  'tickets/[id]/equipment': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/fulfillment': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/fulfillment/receipt': pending(PENDING_TICKET_CHILD),
  workspace: pending(
    'Combina getTicketFeed, getCustomerCompanies y knowledgeWorkspaceArticles (cubiertos por separado); falta el caso del cuerpo completo para cliente (miembros vacíos).',
  ),
  // — Adjuntos —
  attachments: pending(PENDING_STORAGE),
  'attachments/[id]': pending(PENDING_STORAGE),
  'attachments/[id]/complete': pending(PENDING_STORAGE),
  'attachments/[id]/download': workspace(['attachments-by-id']),
  'attachments/[id]/preview': workspace(['attachments-by-id']),
  'attachments/cleanup': pending(PENDING_STORAGE),
  'attachments/reserve': pending(PENDING_STORAGE),
  'attachments/upload': pending(PENDING_STORAGE),
  // — Empresas cliente y miembros —
  companies: workspace(['customer-companies-and-members', 'client-manager-scope']),
  'companies/[id]': workspace(['customer-companies-and-members']),
  members: workspace([
    'customer-companies-and-members',
    'member-areas',
    'member-attributes-audit',
    'member-attributes-import-and-requests',
  ]),
  'members/[id]': workspace(['customer-companies-and-members', 'member-areas', 'member-attributes-audit']),
  // F1: área, cargo y categoría de los usuarios.
  areas: workspace(['member-areas']),
  'areas/[id]': workspace(['member-areas']),
  'members/[id]/invite': pending(PENDING_ADMIN),
  'members/[id]/password-reset': pending(PENDING_ADMIN),
  'members/[id]/erase': pending(PENDING_ADMIN),
  'members/import': pending(PENDING_ADMIN),
  'members/invitations': pending(PENDING_ADMIN),
  'members/access-requests': pending(PENDING_ADMIN),
  'members/access-requests/decisions': pending(PENDING_ADMIN),
  // — Equipo, asignación e informes —
  'agent-availability': workspace(['assignment-rules-and-availability']),
  'assignment-rules': workspace(['assignment-rules-and-availability']),
  'assignment-rules/[id]': workspace(['assignment-rules-and-availability']),
  'metrics/agents': workspace(['agent-metrics']),
  'metrics/monthly': workspace(['monthly-metrics']),
  'reports/company': pending(PENDING_FEATURE),
  'reports/monthly': pending(PENDING_FEATURE),
  'reports/monthly/[id]': pending(PENDING_FEATURE),
  'reports/monthly/[id]/download': pending(PENDING_FEATURE),
  escalations: pending(PENDING_ADMIN),
  // — Conocimiento —
  articles: workspace(['articles']),
  'articles/[id]': workspace(['articles']),
  knowledge: pending(PENDING_FEATURE),
  'knowledge/[id]': pending(PENDING_FEATURE),
  'knowledge/[id]/review': pending(PENDING_FEATURE),
  'knowledge/[id]/publications': pending(PENDING_FEATURE),
  'knowledge/suggestions': pending(PENDING_FEATURE),
  'saved-replies': pending(PENDING_ADMIN),
  'saved-replies/[id]': pending(PENDING_ADMIN),
  // — Organización del trabajo y automatización —
  'saved-views': workspace(['saved-views']),
  'saved-views/[id]': workspace(['saved-views']),
  'organization/catalog': pending(PENDING_FEATURE),
  'task-templates': pending(PENDING_FEATURE),
  'ticket-tasks/[id]': pending(PENDING_FEATURE),
  'automation/executions': pending(PENDING_FEATURE),
  'automation/rules': pending(PENDING_FEATURE),
  'automation/rules/[id]/versions': pending(PENDING_FEATURE),
  'automation/settings': pending(PENDING_FEATURE),
  'automation/simulate': pending(PENDING_FEATURE),
  // — Equipos y servicios —
  equipment: workspace(['equipment']),
  'equipment/[id]': workspace(['equipment']),
  'equipment/import': pending(PENDING_ADMIN),
  'equipment/mine': pending(PENDING_CLIENT),
  'equipment/mine/[id]': pending(PENDING_CLIENT),
  'contact-phone': pending(PENDING_CLIENT),
  fulfillments: pending(PENDING_FEATURE),
  'fulfillments/mine': pending(PENDING_CLIENT),
  'service-context': pending(PENDING_FEATURE),
  'service-context/[resource]/[id]': pending(PENDING_FEATURE),
  'service-context/assets/[id]/tickets': pending(PENDING_FEATURE),
  'service-context/contracts/[id]/documents': pending(PENDING_FEATURE),
  'service-policies': pending(PENDING_ADMIN),
  'service-policies/[scope]': pending(PENDING_ADMIN),
  // — Correo, avisos y configuración —
  alerts: pending('Necesita filas de mailOutbox por destinatario en ambos workspaces; aún no se siembran.'),
  notices: workspace(['campaigns-and-notices']),
  'email-inbound': pending(PENDING_ADMIN),
  'email-inbound/[id]/retry': pending(PENDING_ADMIN),
  notifications: pending(PENDING_ADMIN),
  'notifications/process': pending(PENDING_ADMIN),
  'notifications/settings': pending(PENDING_ADMIN),
  push: pending(PENDING_CLIENT),
  'push/diagnostics': pending(PENDING_CLIENT),
  'push/receipt': pending(PENDING_CLIENT),
  'push/test': pending(PENDING_CLIENT),
  satisfaction: pending(PENDING_ADMIN),
  settings: pending(PENDING_ADMIN),
  'settings/logo': pending(PENDING_ADMIN),
  'evolution/features': pending(PENDING_ADMIN),
  // — Seguridad —
  security: pending(PENDING_ADMIN),
  'security/audit': pending(PENDING_ADMIN),
  'security/export': workspace(['business-export']),
  'security/health': pending(PENDING_ADMIN),
  'security/policy': pending(PENDING_ADMIN),
  'security/sessions': pending(PENDING_ADMIN),
  'workspaces/[workspaceId]/administration': {
    class: 'workspace',
    ownUrl: true,
    cases: ['workspace-url-membership'],
  },

  // — Fuera del despacho por workspace —
  'workspaces/[workspaceId]/[...path]': {
    class: 'other',
    justification:
      'Despachador: solo atiende patrones de WORKSPACE_ROUTE_REGISTRY (404 para el resto); el ámbito lo resuelve requireAccess con la URL.',
  },
  workspaces: {
    class: 'other',
    justification: 'Lista los workspaces de la identidad de la sesión (listIdentityWorkspaces); no lee contenido.',
  },
  'workspaces/invitations/accept': {
    class: 'other',
    justification:
      'Acepta una invitación concreta por hash de token y correo de la sesión; probado en commercial-workspaces.',
  },
  'auth/[...all]': {
    class: 'public',
    justification: 'Better Auth: identidad global de inicio de sesión; no lee datos de ningún workspace.',
  },
  health: { class: 'public', justification: 'Estado del servicio sin datos de inquilinos.' },
  setup: { class: 'public', justification: 'Siempre responde 403: la activación de propietarios es fuera de línea.' },
  'access-requests/intake': {
    class: 'tenant-key',
    justification:
      'Credencial por inquilino, no pública: la clave Bearer del formulario se busca por hash (findIntakeByKeyHash) y fija ownerId y organizationId; no hay sesión ni URL de workspace. Con ella responde hasta 2000 cuentas del workspace (nombre, correo, estado) y las invitaciones aprobadas con su enlace (lib/form-intake-handler.ts). Equivale a un secreto de administración de ese workspace. Falta el caso «la clave de A solo devuelve datos de A» (F0b).',
  },
  'communications/unsubscribe': {
    class: 'tenant-key',
    justification:
      'Enlace de baja de los comunicados informativos, sin sesión ni URL de workspace: el token es HMAC-SHA256 con BETTER_AUTH_SECRET (prefijo daybook-optout-v1) sobre el par (ownerId, memberId), comparado en tiempo constante (lib/control-campaigns-model.ts:139-165); la firma fija ownerId y memberId, nunca el cuerpo. Solo da de baja a esa persona: recordOptOut exige que el miembro sea de ese ownerId, inserta communicationOptOuts y cancela sus correos informativos en cola, todo con ownerId (lib/control-campaigns.ts:562-585), y no devuelve datos (303 a /baja). El token no caduca ni se revoca: quien lo tenga puede repetir la baja (idempotente) mientras no cambie el secreto. recordOptOut con un par que mezcla A y B lo prueba el caso campaigns-and-notices.',
  },
  preferences: {
    class: 'other',
    justification: 'Preferencias personales de la identidad global (userPreferences), sin ownerId.',
  },
  'account/push': {
    class: 'other',
    justification:
      'DELETE al cerrar sesión en todas partes: desactiva, por diseño, las suscripciones push de ese endpoint en TODOS los workspaces de la identidad (members."userId" de la sesión; no acota a un ownerId de la sesión, el JOIN solo exige que suscripción y miembro sean del mismo workspace) y cancela sus entregas pendientes. No lee ni devuelve contenido.',
  },
  'account/security': { class: 'other', justification: 'Seguridad de la identidad global de la sesión (MFA).' },
  'account/security/sessions': { class: 'other', justification: 'Sesiones de la identidad global de la sesión.' },
  assistant: {
    class: 'other',
    justification: 'Bita: requireAssistantAccess la limita a ASSISTANT_WORKSPACE; no se despacha por workspace.',
  },
  'assistant/summary': { class: 'other', justification: 'Bita, limitada a ASSISTANT_WORKSPACE.' },
  'assistant/tickets/[id]/recap': { class: 'other', justification: 'Bita, limitada a ASSISTANT_WORKSPACE.' },
  'assistant/tickets/[id]/draft': {
    class: 'other',
    justification: 'Bita, limitada a ASSISTANT_WORKSPACE; lee el ticket con getTicket.',
  },
  'assistant/tickets/[id]/suggestions': { class: 'other', justification: 'Bita, limitada a ASSISTANT_WORKSPACE.' },
  demo: {
    class: 'other',
    justification: 'requireAdmin del workspace por defecto; crea datos de demostración con su ownerId.',
  },
  backups: {
    class: 'platform-operator',
    justification: 'assertPlatformBackupAccess: operador de plataforma y workspace daybook.',
  },
  'backups/schedule': { class: 'platform-operator', justification: 'assertPlatformBackupAccess.' },
  'backups/schedule/[id]/download': { class: 'platform-operator', justification: 'assertPlatformBackupAccess.' },
  'operator/workspaces': {
    class: 'platform-operator',
    justification: 'requireOperator con MFA; devuelve metadatos y conteos, no contenido.',
  },
  'operator/workspaces/[id]': { class: 'platform-operator', justification: 'requireOperator con MFA reciente.' },
  'control/ping': { class: 'control-signed', justification: 'HMAC + nonce + sesgo de reloj (lib/control-access).' },
  'control/jobs': { class: 'control-signed', justification: 'HMAC + nonce; una sola cuenta de control fija.' },
  'control/accounts': { class: 'control-signed', justification: 'HMAC + nonce; una sola cuenta de control fija.' },
  'control/accounts/email': {
    class: 'control-signed',
    justification: 'HMAC + nonce; una sola cuenta de control fija.',
  },
  'control/accounts/resend': {
    class: 'control-signed',
    justification: 'HMAC + nonce; una sola cuenta de control fija.',
  },
  'control/campaigns': {
    class: 'control-signed',
    justification:
      'Sin sesión: HMAC + nonce + sesgo de reloj (controlRoute, lib/control-access.ts:61-68). El ownerId sale de la cuenta de control fija DAYBOOK_CONTROL_MEMBER_ID (controlMemberAccess, lib/control-access.ts:37-52), nunca del cuerpo. listCampaigns, previewCampaign y createCampaign filtran por ese ownerId (lib/control-campaigns.ts:69, 142-144, 440); la empresa del público se valida con ownerId y organizationId (checkCompany, lib/control-campaigns.ts:105-113), y createCampaign relee al administrador con lockControlAccess (lib/control-campaigns.ts:192). listCampaigns y previewCampaign con la empresa de B los prueba el caso campaigns-and-notices; createCampaign no (exige DAYBOOK_CAMPAIGNS_ENABLED).',
  },
  'control/companies': {
    class: 'control-signed',
    cases: ['control-invite'],
    justification:
      'Sin sesión: HMAC + nonce + sesgo de reloj (controlRoute, lib/control-access.ts:61-68). El ownerId y la organización salen de la cuenta fija DAYBOOK_CONTROL_MEMBER_ID (controlMemberAccess, lib/control-access.ts:37-52), nunca de la URL ni del cuerpo. listControlCompanies filtra "customerCompanies" por ese ownerId y esa organización (lib/control-invite.ts:37). El caso control-invite lista las empresas de A con la cuenta de control de A: están las dos de A y ninguna de B (ni su id ni su marcador), y B lista las suyas.',
  },
  'control/accounts/invite': {
    class: 'control-signed',
    cases: ['control-invite'],
    justification:
      'Sin sesión: HMAC + nonce (controlRoute, lib/control-access.ts:61-68); el ownerId es el de la cuenta fija DAYBOOK_CONTROL_MEMBER_ID (lib/control-access.ts:37-52) y el cuerpo solo nombra una empresa, un correo y un requestId. inviteFromControl busca la empresa con ownerId y organización (companyInWorkspace, lib/control-invite.ts:47-57), el correo solo dentro de ese ownerId (existingPerson, lib/control-invite.ts:76-78) y el requestId en la auditoría de ese ownerId (earlierInvitation, lib/control-invite.ts:118); bloquea con acquireTicketWorkLock y relee al administrador con lockControlAccess (lib/control-invite.ts:191-192). El caso control-invite prueba con la cuenta de control de A: la empresa de B responde company_not_found (también en dryRun) y no crea a nadie; un correo que solo existe en B es una dirección nueva para A y no cambia a B; el mismo requestId en A y en B son dos solicitudes distintas.',
  },
  'control/campaigns/cancel': {
    class: 'control-signed',
    justification:
      'Sin sesión: HMAC + nonce (controlRoute, lib/control-access.ts:61-68); el ownerId es el de la cuenta fija DAYBOOK_CONTROL_MEMBER_ID (lib/control-access.ts:37-52). cancelCampaign bloquea el comunicado por id y ownerId y responde 404 si no es suyo (lib/control-campaigns.ts:489-494); cancela solo correos de ese ownerId (lib/control-campaigns.ts:497-501). El UPDATE final de controlCampaigns filtra por id y ownerId (lib/control-campaigns.ts:503-504; era una excepción heredada M-1, corregida en F0b). El 404 con el id de B lo prueba el caso campaigns-and-notices.',
  },
  'internal/automation-tick': {
    class: 'other',
    justification: 'Tarea interna con secreto Bearer; recorre workspaces activos pasando su ownerId.',
  },
  'internal/backup-tick': { class: 'other', justification: 'Tarea interna con secreto Bearer.' },
  'internal/inbound-tick': {
    class: 'other',
    justification: 'Tarea interna con secreto Bearer; aísla cada workspace.',
  },
  'internal/notification-tick': { class: 'other', justification: 'Tarea interna con secreto Bearer.' },
  'internal/service-context-tick': { class: 'other', justification: 'Tarea interna con secreto Bearer.' },
  'webhooks/resend': {
    class: 'other',
    justification: 'Webhook de entrega firmado por el proveedor; casa por providerId y actualiza con ownerId.',
  },
  'webhooks/resend/inbound': {
    class: 'other',
    justification: 'Correo entrante: la dirección firmada por HMAC fija ownerId y miembro; nunca el contenido.',
  },
};

/**
 * Pruebas de la auditoría (`.jarvis/AUDITORIA-aislamiento.md`, sección 5, numeradas 1–15). Cada número está en
 * COVERED_ISOLATION_TESTS, en PENDING_ISOLATION_TESTS o en ambas (cubierta en parte); la prueba unitaria lo exige.
 */
export const COVERED_ISOLATION_TESTS: { audit: number; cases: string[]; scope: string }[] = [
  {
    audit: 1,
    cases: [
      'tickets-by-id',
      'ticket-mutation-gate',
      'ticket-patch-foreign-ids',
      'messages-and-conversation',
      'attachments-by-id',
      'presence',
      'saved-views',
      'assignment-rules-and-availability',
      'customer-companies-and-members',
      'articles',
      'equipment',
      'campaigns-and-notices',
      'owner-role-scope',
      'other-workspace-unchanged',
    ],
    scope:
      'Funciones de lib de las rutas cubiertas, con ids reales de B (ticket, mensaje, adjunto, equipo, regla, vista, miembro, empresa, comunicado, y en el PATCH de ticket los ids del cuerpo), con owner, admin y agente de A; B intacto al final.',
  },
  { audit: 2, cases: ['workspace-url-membership'], scope: 'Miembro solo de A que pide la URL de B: 403.' },
  {
    audit: 3,
    cases: ['client-own-scope', 'messages-and-conversation', 'attachments-by-id', 'access-rule-equivalence'],
    scope: 'Cliente own: tickets, mensajes, notas internas y adjuntos de otro cliente de su misma empresa.',
  },
  {
    audit: 4,
    cases: ['client-manager-scope', 'customer-companies-and-members'],
    scope: 'Cliente manager: su empresa sí, la otra empresa del mismo workspace no; tampoco la lista ajena.',
  },
  { audit: 5, cases: ['live-membership-change'], scope: 'Cambio de empresa de un manager durante la sesión.' },
  { audit: 6, cases: ['attachments-by-id'], scope: 'Descarga y vista previa con id de B; sin leer almacenamiento.' },
  {
    audit: 7,
    cases: ['ticket-search-and-counts', 'agent-metrics', 'monthly-metrics', 'business-export', 'canary-reads'],
    scope:
      'Búsqueda, conteos, contactos, métricas por agente, balance mensual (F6) y exportación del negocio, con el marcador de B; y el canario: cada lectura de CANARY_READS (alertas, informes mensuales, conocimiento, Bita, organización, tareas, relaciones, respuestas guardadas…) como owner, admin, agente, cliente own y manager de A, sin marcador ni ids de B y con el de A. Los agregados de CANARY_EXACT_READS (conteos, departamentos, feed, alertas, métricas, informes, exportación…) se comparan además por valor exacto con lo calculado solo con datos de A. La configuración, la automatización, las políticas, las solicitudes de acceso, las suscripciones push y los recordatorios de servicio tienen fila de A y de B (seedConfig), y fila de B apuntando a ids de A donde hay un segundo filtro (crossConfig). Las lecturas de una sola fila por ownerId detectan la fuga solo si la primera fila de la tabla no es la de A: B se siembra antes que A en seedConfig y plant, y un workspace señuelo sin acceso, sembrado antes de seed(A), precede a A en organizations y notificationSettings (I-7); depende del orden físico, que Postgres no garantiza.',
  },
  { audit: 10, cases: ['business-export'], scope: 'Exportación del negocio de A: 0 filas ni archivos de B.' },
  {
    audit: 12,
    cases: ['workspace-url-membership'],
    scope: 'Operador de plataforma real (DAYBOOK_PLATFORM_OPERATOR_USER_IDS) sin membresía: 403 en A y en B.',
  },
];

/** Lo que la prueba de base todavía no cubre, con su motivo. Un número puede repetirse con varios huecos. */
export const PENDING_ISOLATION_TESTS: { audit: number; reason: string }[] = [
  {
    audit: 1,
    reason:
      'Matriz HTTP completa por ruta (arnés HTTP de F0b): la prueba de base ejercita funciones de lib; las rutas pending y parciales del manifiesto siguen sin caso propio, entre ellas /api/workspace con un cliente (miembros vacíos).',
  },
  {
    audit: 1,
    reason:
      'ids de B en el cuerpo de la lógica escrita dentro de las rutas: POST tickets (requesterMemberId, assigneeMemberId, attachmentIds), POST messages (replyToMessageId, mentionMemberIds, attachmentIds) y relations (targetTicketId, id), organization (tagIds, requestTypeId), service-context (assetIds, contractIds), task-templates (templateId) y tasks (assigneeMemberId). Solo el PATCH de ticket está cubierto (ticket-patch-foreign-ids). Verificado en el código: followers (solo { following }) y tickets/[id]/equipment (solo GET) no reciben un segundo id; les falta solo el caso con un ticket de B.',
  },
  {
    audit: 1,
    reason:
      'Un cursor de paginación emitido en A y usado en B (lista y búsqueda de tickets, conversación, contactos): no se siembran páginas suficientes ni se cruza el cursor.',
  },
  {
    audit: 1,
    reason:
      'La clave del formulario de registro (access-requests/intake, clase tenant-key): falta probar que la clave de A solo devuelve cuentas e invitaciones de A.',
  },
  {
    audit: 3,
    reason:
      'Cliente own frente a otro cliente de su misma empresa en equipos propios, alertas e informes: rutas pending de cliente.',
  },
  {
    audit: 5,
    reason: 'Cambio de permiso en vivo (manager → own) durante la sesión: solo se prueba cambio de empresa.',
  },
  {
    audit: 6,
    reason:
      'Reserva, finalización y limpieza de adjuntos necesitan almacenamiento privado o subida en curso. Sus UPDATE ya filtran por ownerId (hallazgo M-1, corregido en F0b; lo vigila scripts/tenant-sql-scan.test.ts).',
  },
  {
    audit: 7,
    reason:
      'El canario no ejecuta las lecturas de CANARY_EXCLUDED (identidad global, respaldo de plataforma, almacenamiento privado, clave del formulario, salud del correo entrante sin trabajos sembrados) y 9 de sus lecturas no tienen control positivo (presencia, progreso, encuesta, entrega de correo, sugerencias y resumen del ticket, destinatarios de avisos, comunicados del portal y trabajos de control); tampoco ejecuta escrituras con ids de B como marcar alertas leídas; tampoco cruza clientes de la misma empresa en cada lectura.',
  },
  { audit: 8, reason: 'Correo entrante firmado de A con ticket de B: requiere el flujo de correo entrante completo.' },
  {
    audit: 9,
    reason: 'Tareas programadas con fallo forzado de un workspace: fuera de las funciones de lectura de lib.',
  },
  {
    audit: 10,
    reason:
      'Respaldo de plataforma del workspace daybook (lib/workspace-backup.ts), que incluye authUser y authAccount: falta probar que el archivo de A no lleva filas ni identidades de B.',
  },
  {
    audit: 11,
    reason:
      'Identidad compartida entre A y B (restablecimiento y borrado): cubierta en parte por check-member-erasure-database.mjs, no aquí.',
  },
  {
    audit: 12,
    reason:
      'Control API (firma, nonce, reuso) y MFA del operador: cubiertos fuera de esta prueba, en check-control-accounts y check-commercial-workspaces.',
  },
  {
    audit: 13,
    reason:
      'Prueba estática de SQL sin ownerId: cubierta por scripts/tenant-sql-scan.test.ts (sin base, heurística con lista congelada y tope), no por un caso de base. Queda fuera lo que la heurística no ve: SQL armado dentro de ${…} o uniendo arreglos, filtros condicionales y una JOIN sin ownerId dentro de una sentencia que sí filtra por otra tabla.',
  },
  { audit: 14, reason: 'Esquema con RLS o FK compuestas: depende de F-01, que cambia el esquema (fuera de F0).' },
  { audit: 15, reason: 'Funciones futuras (área, cargo, categoría, matriz): se agregan con F1-F5.' },
];

export function auditCoverageProblems(
  covered: { audit: number; cases: string[]; scope: string }[],
  pending: { audit: number; reason: string }[],
  cases: Set<string>,
): string[] {
  const problems: string[] = [];
  for (const item of [...covered, ...pending])
    if (!Number.isInteger(item.audit) || item.audit < 1 || item.audit > 15)
      problems.push(`Número de prueba de la auditoría fuera de 1–15: ${item.audit}`);
  for (const item of covered) {
    if (!item.cases.length || item.scope.trim().length < 20)
      problems.push(`La prueba ${item.audit} de la auditoría figura cubierta sin casos ni alcance.`);
    for (const name of item.cases)
      if (!cases.has(name))
        problems.push(`La prueba ${item.audit} de la auditoría nombra un caso inexistente: ${name}`);
  }
  for (let audit = 1; audit <= 15; audit++)
    if (!covered.some(item => item.audit === audit) && !pending.some(item => item.audit === audit))
      problems.push(`Prueba ${audit} de la auditoría sin marcar como cubierta ni pendiente.`);
  return problems;
}

/** `ruta relativa a app/api` → patrón con que el registro la despacha, leído del texto del registro. */
export function registeredWorkspaceRoutes(source: string): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const match of source.matchAll(/import \* as (\w+) from '@\/app\/api\/(.+)\/route';/g))
    aliases.set(match[1], match[2]);
  const routes = new Map<string, string>();
  for (const match of source.matchAll(/pattern: new RegExp\('([^']+)'\),[^}]*handlers: (\w+) \}/g)) {
    const route = aliases.get(match[2]);
    routes.set(route ?? `<alias sin import: ${match[2]}>`, match[1]);
  }
  for (const [alias, route] of aliases)
    if (![...routes.keys()].includes(route)) routes.set(route, `<sin patrón: ${alias}>`);
  return routes;
}

/** Casos declarados como `isolationCase('nombre', …)` en la prueba de base de datos. */
export function declaredIsolationCases(source: string): Set<string> {
  return new Set([...source.matchAll(/isolationCase\(\s*'([a-z0-9-]+)'/g)].map(match => match[1]));
}

const sample = (route: string) => route.replace(/\[\.\.\.[^\]]+\]/g, 'a/b').replace(/\[[^\]]+\]/g, '123');

export function tenantIsolationProblems(input: {
  routes: string[];
  registry: Map<string, string>;
  manifest: Record<string, TenantRouteEntry>;
  cases: Set<string>;
}): string[] {
  const problems: string[] = [];
  const routes = new Set(input.routes);
  const used = new Set<string>(ROUTE_INDEPENDENT_CASES);
  for (const route of input.routes)
    if (!input.manifest[route]) problems.push(`Ruta sin clasificar en el manifiesto: ${route}`);
  for (const [route, entry] of Object.entries(input.manifest)) {
    if (!routes.has(route)) {
      problems.push(`Entrada huérfana del manifiesto (no existe la ruta): ${route}`);
      continue;
    }
    const registered = input.registry.has(route);
    if (!(TENANT_ROUTE_CLASSES as readonly string[]).includes(entry.class)) {
      problems.push(`Clase desconocida para ${route}: ${entry.class}`);
      continue;
    }
    if (entry.class === 'workspace') {
      if (!registered && !(entry.ownUrl && route.startsWith('workspaces/[workspaceId]/')))
        problems.push(`Ruta por workspace fuera del registro y sin URL propia de workspace: ${route}`);
      const cases = entry.cases ?? [];
      if (!cases.length && !entry.pending?.trim())
        problems.push(`Ruta por workspace sin caso ni motivo pendiente: ${route}`);
      for (const name of cases) {
        used.add(name);
        if (!input.cases.has(name))
          problems.push(`Caso inexistente en check-tenant-isolation-database.mjs para ${route}: ${name}`);
      }
    } else {
      if (registered) problems.push(`Ruta despachada por workspace clasificada como ${entry.class}: ${route}`);
      if (!entry.justification?.trim()) problems.push(`Ruta ${route} (${entry.class}) sin justificación.`);
      // Solo las rutas firmadas del Centro pueden citar casos A/B reales (el ownerId sale de la cuenta de control fija).
      if (entry.cases?.length && entry.class !== 'control-signed')
        problems.push(`Ruta ${route} (${entry.class}) no debe declarar casos por workspace.`);
      for (const name of entry.class === 'control-signed' ? (entry.cases ?? []) : []) {
        used.add(name);
        if (!input.cases.has(name))
          problems.push(`Caso inexistente en check-tenant-isolation-database.mjs para ${route}: ${name}`);
      }
    }
  }
  for (const [route, pattern] of input.registry) {
    if (!routes.has(route)) problems.push(`El registro importa una ruta inexistente: ${route}`);
    else if (pattern.startsWith('<') || !new RegExp(pattern).test(sample(route)))
      problems.push(`El patrón del registro no despacha su propia ruta: ${route} (${pattern})`);
  }
  for (const name of input.cases)
    if (!used.has(name)) problems.push(`Caso de base de datos sin ruta ni lista independiente: ${name}`);
  return problems;
}

/** Listas congeladas en `scripts/tenant-isolation.test.ts`: cambiar cualquiera exige editar esa prueba. */
export interface FrozenClassification {
  /** Rutas `workspace` sin ningún caso. Exacta. */
  pending: readonly string[];
  /** Rutas `workspace` con casos y además un motivo `pending` por lo que no ejercitan. Exacta. */
  partial: readonly string[];
  /** Tope de `pending`: igual al largo de la lista; solo puede bajar. */
  pendingCeiling: number;
  /** Cada ruta fuera de la clase `workspace`, con su clase exacta. */
  outsideWorkspace: Readonly<Record<string, string>>;
}

const isPending = (entry: TenantRouteEntry) =>
  entry.class === 'workspace' && !entry.cases?.length && Boolean(entry.pending?.trim());
const isPartial = (entry: TenantRouteEntry) =>
  entry.class === 'workspace' && Boolean(entry.cases?.length) && Boolean(entry.pending?.trim());

export function frozenClassificationProblems(
  manifest: Record<string, TenantRouteEntry>,
  frozen: FrozenClassification,
): string[] {
  const problems: string[] = [];
  if (frozen.pending.length > frozen.pendingCeiling)
    problems.push(`La lista pending creció por encima del tope: ${frozen.pending.length} > ${frozen.pendingCeiling}`);
  else if (frozen.pending.length < frozen.pendingCeiling)
    problems.push(`El tope de pending tiene holgura: baja pendingCeiling a ${frozen.pending.length}`);
  const pending = new Set(frozen.pending),
    partial = new Set(frozen.partial);
  for (const [route, entry] of Object.entries(manifest)) {
    if (isPending(entry) && !pending.has(route)) problems.push(`Ruta pending fuera de la lista congelada: ${route}`);
    if (isPartial(entry) && !partial.has(route)) problems.push(`Ruta partial fuera de la lista congelada: ${route}`);
    if (entry.class !== 'workspace' && frozen.outsideWorkspace[route] !== entry.class)
      problems.push(`Ruta fuera de workspace no congelada o con otra clase: ${route} (${entry.class})`);
  }
  for (const route of frozen.pending)
    if (!manifest[route] || !isPending(manifest[route]))
      problems.push(`Ruta congelada como pending que ya no lo es (quítala y baja el tope): ${route}`);
  for (const route of frozen.partial)
    if (!manifest[route] || !isPartial(manifest[route]))
      problems.push(`Ruta congelada como partial que ya no lo es: ${route}`);
  for (const [route, kind] of Object.entries(frozen.outsideWorkspace))
    if (manifest[route]?.class !== kind) problems.push(`Ruta congelada como ${kind} que ya no lo es: ${route}`);
  return problems;
}
