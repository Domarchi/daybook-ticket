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
  'other-workspace-unchanged',
];

const PENDING_FEATURE =
  'Depende de una función de evolución activa y de sus filas propias; falta sembrarlas en la prueba de dos workspaces.';
const PENDING_TICKET_CHILD =
  'La función propia no se ejercita aún; su lectura pasa por getTicket/lockTicket, cubiertos por tickets-by-id y ticket-mutation-gate.';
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
  'tickets/[id]/organization': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/relations': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/service-context': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/task-templates': pending(PENDING_TICKET_CHILD),
  'tickets/[id]/tasks': pending(PENDING_TICKET_CHILD),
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
  members: workspace(['customer-companies-and-members']),
  'members/[id]': workspace(['customer-companies-and-members']),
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
  preferences: {
    class: 'other',
    justification: 'Preferencias personales de la identidad global (userPreferences), sin ownerId.',
  },
  'account/push': {
    class: 'other',
    justification: 'Suscripciones push de la propia cuenta, filtradas por ownerId y memberId de la sesión.',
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

/** Pruebas de la auditoría (sección 5) que la prueba de base todavía no cubre, con su motivo. */
export const PENDING_ISOLATION_TESTS: { audit: number; reason: string }[] = [
  {
    audit: 1,
    reason:
      'Matriz HTTP completa por ruta: la prueba de base ejercita funciones de lib; las rutas marcadas pending en el manifiesto siguen sin caso propio.',
  },
  {
    audit: 6,
    reason:
      'Reserva, finalización y limpieza de adjuntos necesitan almacenamiento privado; solo descarga y vista previa.',
  },
  {
    audit: 7,
    reason: 'Alertas, informes mensuales y Bita: requieren mailOutbox, la función de conocimiento o el asistente.',
  },
  { audit: 8, reason: 'Correo entrante firmado de A con ticket de B: requiere el flujo de correo entrante completo.' },
  {
    audit: 9,
    reason: 'Tareas programadas con fallo forzado de un workspace: fuera de las funciones de lectura de lib.',
  },
  {
    audit: 11,
    reason:
      'Identidad compartida (restablecimiento y borrado): cubierta en parte por check-member-erasure-database.mjs.',
  },
  { audit: 12, reason: 'Control API y operador: cubiertos por check-control-accounts y commercial-workspaces.' },
  {
    audit: 13,
    reason: 'Prueba estática de SQL sin ownerId: necesita un analizador de consultas y una lista blanca acordada.',
  },
  { audit: 14, reason: 'Esquema con RLS o FK compuestas: depende de F-01, que cambia el esquema (fuera de F0).' },
  { audit: 15, reason: 'Funciones futuras (área, cargo, categoría, matriz): se agregan con F1-F5.' },
];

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
      if (entry.cases?.length) problems.push(`Ruta ${route} (${entry.class}) no debe declarar casos por workspace.`);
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
