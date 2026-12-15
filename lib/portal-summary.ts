import { isFinalStage, type FulfillmentStage } from './fulfillment-model';

/**
 * «3 tickets en curso · 1 requerimiento · 2 solucionados»: the line under the portal's greeting. Counted as the app
 * counts it (mobile home): a requirement still being followed is said apart, not also as a ticket in progress.
 */
export function portalSummary(
  open: number,
  solved: number,
  requirements: { stage: FulfillmentStage }[] | null,
): string {
  const followed = (requirements ?? []).filter(item => !isFinalStage(item.stage)).length;
  const tickets = Math.max(0, open - followed);
  return [
    `${tickets} ${tickets === 1 ? 'ticket en curso' : 'tickets en curso'}`,
    ...(followed ? [`${followed} ${followed === 1 ? 'requerimiento' : 'requerimientos'}`] : []),
    `${solved} ${solved === 1 ? 'solucionado' : 'solucionados'}`,
  ].join(' · ');
}
