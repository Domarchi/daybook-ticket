/**
 * Words the app shares with the web but cannot import (their files depend on packages the app does not install).
 * `scripts/mobile-labels.test.ts` at the repository root fails when one of them stops matching the web.
 */
/** Labels of the tracking line, the same words as the web (lib/fulfillment-model.ts). */
export const STAGE_LABELS = {
  requested: 'Solicitado',
  in_progress: 'En gestión',
  ready: 'Listo para entregar',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
} as const;
export const STAGE_DESCRIPTIONS = {
  requested: 'Recibimos tu requerimiento.',
  in_progress: 'El equipo lo está gestionando.',
  ready: 'Está listo y se coordinará la entrega.',
  delivered: 'Fue entregado.',
  cancelled: 'El requerimiento se canceló.',
} as const;
export const TRACK_STAGES = ['requested', 'in_progress', 'ready', 'delivered'] as const;

export const PRIORITY_LABELS = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' } as const;

/**
 * F2: the team's choice that sends no priority, so the server derives it from the requester's category (the web's
 * `<option value="">` in app/desk-parts/ticket-form.tsx).
 */
export const PRIORITY_BY_REQUESTER = 'Según el solicitante';

/**
 * The hint under the priority of the team's form: the web's `creationPriorityHint` (lib/ticket-priority.ts) for a
 * person who does not see categories. The app never keeps one (memberSchema drops "userTier"), so owners and admins
 * read it too; the category is never named on the phone.
 */
export function creationPriorityHint(input: { requester: object | null; chosen?: string | null }): string {
  const chosen = input.chosen;
  if (chosen && Object.keys(PRIORITY_LABELS).includes(chosen))
    return `Elegida a mano: nacerá con prioridad ${PRIORITY_LABELS[chosen as keyof typeof PRIORITY_LABELS]}, marcada como «Manual».`;
  if (!input.requester) return `Sin cuenta vinculada: nacerá con prioridad ${PRIORITY_LABELS.normal}.`;
  return 'Se calcula con la categoría del solicitante al crear el ticket.';
}

export const REQUIREMENTS = [
  { id: 'equipment', label: 'Equipos' },
  { id: 'user_accounts', label: 'Cuentas de usuarios' },
  { id: 'applications', label: 'Aplicaciones' },
  { id: 'folder_permissions', label: 'Permisos de carpetas' },
  { id: 'other', label: 'Otros' },
] as const;
export type RequirementId = (typeof REQUIREMENTS)[number]['id'];

export const EQUIPMENT_KINDS = [
  { id: 'computer', label: 'Computador' },
  { id: 'monitor', label: 'Monitor' },
  { id: 'keyboard', label: 'Teclado' },
  { id: 'mouse', label: 'Mouse' },
  { id: 'printer', label: 'Impresora' },
  { id: 'docking', label: 'Docking' },
  { id: 'phone', label: 'Celular' },
  { id: 'other_device', label: 'Otro' },
] as const;
export type EquipmentKind = (typeof EQUIPMENT_KINDS)[number]['id'];

/** Why a requirement is late, the same list as the web (lib/fulfillment-model.ts). */
export const DELAY_REASONS = [
  { id: 'supplier', label: 'Proveedor' },
  { id: 'out_of_stock', label: 'Sin stock' },
  { id: 'approval_pending', label: 'Aprobación pendiente' },
  { id: 'logistics', label: 'Logística' },
  { id: 'other', label: 'Otro' },
] as const;
export type DelayReason = (typeof DELAY_REASONS)[number]['id'];

type Stage = keyof typeof STAGE_LABELS;
const ALL_STAGES = ['requested', 'in_progress', 'ready', 'delivered', 'cancelled'] as const;

/**
 * The stages the team may move a requirement to, the web's `stageOptions`: forward (skipping steps is fine), the
 * one step back from «Listo para entregar» to «En gestión», and cancelling. Delivered and cancelled are final.
 */
export function stageOptions(from: Stage): Stage[] {
  if (from === 'delivered' || from === 'cancelled') return [];
  const at = (stage: Stage) => (TRACK_STAGES as readonly string[]).indexOf(stage);
  return ALL_STAGES.filter(
    to => to !== from && (to === 'cancelled' || at(to) > at(from) || (from === 'ready' && to === 'in_progress')),
  );
}

/** Moving there needs a reason in words: cancelling, or going back. */
export function stageNeedsReason(from: Stage, to: Stage): boolean {
  return to === 'cancelled' || (from === 'ready' && to === 'in_progress');
}

/** What failed: groups and their elements, the web's fixed classification (lib/ticket-category-model.ts). */
export const FAULT_GROUPS = [
  {
    id: 'equipment',
    label: 'Equipos y periféricos',
    elements: [
      { id: 'monitor', label: 'Monitor' },
      { id: 'computer', label: 'Computador' },
      { id: 'keyboard', label: 'Teclado' },
      { id: 'mouse', label: 'Mouse' },
      { id: 'printer', label: 'Impresora' },
      { id: 'docking', label: 'Docking' },
      { id: 'phone', label: 'Celular' },
      { id: 'other_device', label: 'Otro' },
    ],
  },
  {
    id: 'connectivity',
    label: 'Conectividad',
    elements: [
      { id: 'internet', label: 'Servicios Internet' },
      { id: 'mobile_network', label: 'Redes móviles' },
      { id: 'computer_network', label: 'Red computacional' },
      { id: 'wifi', label: 'Red WiFi' },
    ],
  },
  { id: 'access', label: 'Acceso y contraseñas', elements: [] },
  { id: 'microsoft_apps', label: 'Aplicaciones Microsoft', elements: [] },
  { id: 'other_apps', label: 'Aplicaciones No Microsoft', elements: [] },
  { id: 'daybook_apps', label: 'Aplicaciones DayBook', elements: [] },
  { id: 'other', label: 'Otros', elements: [] },
] as const;

/** Titles of the ticket's activity, the web's own words (app/team-tools.tsx). */
export const ACTIVITY_LABELS: Record<string, string> = {
  automation_applied: 'Regla interna aplicada',
  task_template_applied: 'Plantilla de tareas aplicada',
  ticket_linked: 'Caso vinculado',
  ticket_unlinked: 'Vínculo retirado',
  service_context: 'Contexto del servicio actualizado',
  organization: 'Organización del ticket actualizada',
  task_created: 'Tarea interna creada',
  task_updated: 'Tarea interna actualizada',
  isTest: 'Marca de prueba',
  category: 'Clasificación actualizada',
  fulfillment: 'Seguimiento del requerimiento',
  fulfillment_delay: 'Retraso informado',
  fulfillment_date: 'Fecha comprometida',
  fulfillment_receipt: 'Recepción confirmada',
  automatic_assignment: 'Asignación automática',
  status: 'Estado actualizado',
  priority: 'Prioridad actualizada',
  assigneeMemberId: 'Responsable actualizado',
  customerCompanyId: 'Empresa actualizada',
  requesterMemberId: 'Solicitante actualizado',
  subject: 'Asunto actualizado',
  department: 'Departamento actualizado',
  created: 'Ticket creado',
  ticket_created: 'Ticket creado',
  claimed: 'Ticket tomado',
  assigned: 'Responsable actualizado',
  reassigned: 'Responsable actualizado',
  assignment_changed: 'Responsable actualizado',
  status_changed: 'Estado actualizado',
  priority_changed: 'Prioridad actualizada',
  department_changed: 'Departamento actualizado',
  company_linked: 'Empresa vinculada',
  company_changed: 'Empresa actualizada',
  replied: 'Respuesta registrada',
  reply_created: 'Respuesta registrada',
  note_created: 'Nota interna registrada',
  reopened: 'Ticket reabierto',
  resolved: 'Ticket solucionado',
  updated: 'Ticket actualizado',
};

/** Where a form registration stands, the web's words (lib/access-request-model.ts). */
export const ACCESS_REQUEST_LABELS: Record<string, string> = {
  pending: 'Por decidir',
  approved: 'Aprobada: se enviará el correo',
  invited: 'Invitada',
  not_ticket: 'No usa Ticket',
  already_member: 'Ya tenía cuenta',
};
/** What an administrator can still send to Ticket (a «No usa Ticket» can be changed). */
export const DECIDABLE_STATUSES = ['pending', 'not_ticket'] as const;
