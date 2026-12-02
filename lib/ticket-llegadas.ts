// Qué tickets acaban de llegar a la bandeja abierta. Un ticket «llega» cuando aparece en una recarga de la misma
// vista (misma búsqueda, filtros y página), no estaba en la carga anterior y se creó después de abrir esa vista.
// Lo que entra por paginar, buscar o filtrar es otra vista, y no cuenta.

/** Cuánto dura la marca dorada del ticket recién llegado (la marca se apaga sola en unos 3 s). */
export const LLEGADA_MS = 3200;

/** Diferencia de reloj tolerada entre el servidor (`createdAt`) y el navegador (`desde`). */
export const LLEGADA_HOLGURA_MS = 150_000;

/** Más que esto de una vez no es «llegó un ticket» sino una carga masiva (ejemplos, importación): no se anima. */
export const LLEGADAS_MAX = 5;

export function ticketsLlegados(
  conocidos: ReadonlySet<number>,
  items: readonly { id: number; createdAt: string }[],
  desde: number,
): number[] {
  const llegados = items
    .filter(ticket => !conocidos.has(ticket.id))
    .filter(ticket => {
      const creado = Date.parse(ticket.createdAt);
      return Number.isFinite(creado) && creado >= desde - LLEGADA_HOLGURA_MS;
    })
    .map(ticket => ticket.id);
  return llegados.length > LLEGADAS_MAX ? [] : llegados;
}
