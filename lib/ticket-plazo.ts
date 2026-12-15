// El plazo de un ticket como barra que se llena: qué parte ya se consumió, en qué tramo está y cómo se dice.
// Cuentas puras, sin reloj propio: quien llama pasa `now` (en el equipo, el mismo reloj de 30 s de la bandeja).
import { isFinished } from './ticket-status';
import type { Ticket } from './types';

/** Desde qué parte consumida el plazo pasa a ámbar. */
export const PLAZO_CERCA = 0.75;

/** `a-tiempo` es verde, `cerca` es ámbar (desde el 75 %) y `vencido` es rojo. */
export type TramoPlazo = 'a-tiempo' | 'cerca' | 'vencido';

export interface PlazoConsumido {
  /** De 0 a 1: la parte del plazo que ya pasó. Llega a 1 al vencer y no sigue creciendo. */
  fraccion: number;
  tramo: TramoPlazo;
}

/**
 * Cuánto del plazo se consumió entre `inicio` y `vence`. Sin fechas válidas, o con un plazo que vence antes de
 * empezar, no hay barra que dibujar y devuelve null.
 */
export function plazoConsumido(inicio: string, vence: string, now: number): PlazoConsumido | null {
  const desde = Date.parse(inicio),
    hasta = Date.parse(vence);
  if (!Number.isFinite(desde) || !Number.isFinite(hasta) || !Number.isFinite(now) || hasta <= desde) return null;
  if (now >= hasta) return { fraccion: 1, tramo: 'vencido' };
  const fraccion = Math.min(1, Math.max(0, (now - desde) / (hasta - desde)));
  return { fraccion, tramo: fraccion >= PLAZO_CERCA ? 'cerca' : 'a-tiempo' };
}

/**
 * El plazo dicho corto: «Quedan 5 h», «Quedan 40 min», «Vence ahora», «Vencido hace 2 h». Redondea al minuto, como
 * `sla()` de la bandeja; desde dos días se cuenta en días.
 */
export function plazoTexto(vence: string, now: number): string {
  const hasta = Date.parse(vence);
  if (!Number.isFinite(hasta)) return '';
  const minutos = Math.round((hasta - now) / 60_000);
  if (minutos === 0) return 'Vence ahora';
  const cuanto = Math.abs(minutos);
  const dicho =
    cuanto < 60 ? `${cuanto} min` : cuanto < 2880 ? `${Math.floor(cuanto / 60)} h` : `${Math.floor(cuanto / 1440)} d`;
  return minutos > 0 ? `Quedan ${dicho}` : `Vencido hace ${dicho}`;
}

/**
 * Lo que muestra la tarjeta del plazo en la vista del ticket. Un ticket terminado dice «Completado» y no lleva barra.
 * El plazo corre desde que empezó a contar el acuerdo de servicio (`slaStartedAt`) o, si no hay, desde que se creó.
 */
export function plazoDelTicket(
  ticket: Pick<Ticket, 'status' | 'createdAt' | 'dueAt' | 'slaStartedAt'>,
  now: number,
): { texto: string; barra: PlazoConsumido | null; vencido: boolean } {
  if (isFinished(ticket.status)) return { texto: 'Completado', barra: null, vencido: false };
  const inicio =
    ticket.slaStartedAt && Number.isFinite(Date.parse(ticket.slaStartedAt)) ? ticket.slaStartedAt : ticket.createdAt;
  const barra = plazoConsumido(inicio, ticket.dueAt, now);
  const hasta = Date.parse(ticket.dueAt);
  return {
    texto: plazoTexto(ticket.dueAt, now),
    barra,
    vencido: Number.isFinite(hasta) && now >= hasta,
  };
}

/** El tramo del chip del plazo en la bandeja: `normal` sin color, `cerca` en ámbar, `vencido` en rojo. */
export type TramoChip = 'normal' | 'cerca' | 'vencido' | 'terminado';

/** Una duración en minutos dicha corta: «45 min», «5 h», «2 d 21 h». Desde un día se cuentan días y horas. */
export function duracionCorta(minutos: number): string {
  const total = Math.max(0, Math.round(minutos));
  if (total < 60) return `${total} min`;
  if (total < 1440) return `${Math.floor(total / 60)} h`;
  const dias = Math.floor(total / 1440),
    horas = Math.floor((total % 1440) / 60);
  return horas ? `${dias} d ${horas} h` : `${dias} d`;
}

/**
 * El chip del plazo en la bandeja y las tarjetas: cuánto queda («2 d 21 h», «45 min») o desde cuándo venció
 * («Vencido hace 3 h»), con el mismo tramo que la barra del ticket. Un ticket terminado dice su estado.
 */
export function plazoChip(
  ticket: Pick<Ticket, 'status' | 'createdAt' | 'dueAt' | 'slaStartedAt'>,
  now: number,
): { texto: string; tramo: TramoChip } {
  if (isFinished(ticket.status))
    return { texto: ticket.status === 'closed' ? 'Cerrado' : 'Solucionado', tramo: 'terminado' };
  const hasta = Date.parse(ticket.dueAt);
  if (!Number.isFinite(hasta) || !Number.isFinite(now)) return { texto: '', tramo: 'normal' };
  const minutos = Math.round((hasta - now) / 60_000);
  if (minutos === 0) return { texto: 'Vence ahora', tramo: now >= hasta ? 'vencido' : 'cerca' };
  if (minutos < 0) return { texto: `Vencido hace ${duracionCorta(-minutos)}`, tramo: 'vencido' };
  const { barra } = plazoDelTicket(ticket, now);
  return { texto: `Vence en ${duracionCorta(minutos)}`, tramo: barra?.tramo === 'cerca' ? 'cerca' : 'normal' };
}
