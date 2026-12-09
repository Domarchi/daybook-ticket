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
