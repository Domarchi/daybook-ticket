'use client';
// Los ganchos del movimiento de Ticket por dentro (app/adentro.css). Todos distinguen un cambio real de la primera
// pintura: lo que ya estaba al montar no se anima, y nada se anima al escribir, buscar, filtrar ni paginar.
import { useEffect, useState } from 'react';
import { LLEGADA_MS, ticketsLlegados } from '@/lib/ticket-llegadas';
import { workspaceStorageKey } from '@/lib/workspace-client';

/**
 * Cuántas veces cambió `value` desde que se montó el componente: 0 en la primera pintura. Sirve de `key` para
 * repetir una animación de entrada en cada cambio, y de bandera para no animar al montar.
 */
export function useCambios<T>(value: T): number {
  const [seguido, setSeguido] = useState({ value, cambios: 0 });
  if (!Object.is(seguido.value, value)) {
    const siguiente = { value, cambios: seguido.cambios + 1 };
    setSeguido(siguiente);
    return siguiente.cambios;
  }
  return seguido.cambios;
}

type Recepcion = {
  vista: string | null;
  items: readonly { id: number; createdAt: string }[] | null;
  desde: number;
  conocidos: ReadonlySet<number>;
  recientes: ReadonlySet<number>;
};

/**
 * Los tickets que acaban de llegar por el feed en vivo a la vista abierta (lib/ticket-llegadas.ts). `vista` es la
 * clave de la búsqueda, los filtros y la página: si cambia, lo que se ve es la carga de base y no se anima. `now` es
 * el reloj de la bandeja; con él se descartan los tickets creados antes de abrir la vista. Los recién llegados
 * quedan marcados LLEGADA_MS y después se sueltan solos.
 */
export function useLlegadas(
  items: readonly { id: number; createdAt: string }[],
  vista: string,
  loading: boolean,
  now: number,
): ReadonlySet<number> {
  const [recepcion, setRecepcion] = useState<Recepcion>({
    vista: null,
    items: null,
    desde: now,
    conocidos: new Set(),
    recientes: new Set(),
  });
  let actual = recepcion;
  if (!loading && (recepcion.vista !== vista || recepcion.items !== items)) {
    const ids = items.map(ticket => ticket.id);
    if (recepcion.vista !== vista) actual = { vista, items, desde: now, conocidos: new Set(ids), recientes: new Set() };
    else {
      const llegados = ticketsLlegados(recepcion.conocidos, items, recepcion.desde);
      actual = {
        ...recepcion,
        items,
        conocidos: new Set([...recepcion.conocidos, ...ids]),
        recientes: llegados.length ? new Set([...recepcion.recientes, ...llegados]) : recepcion.recientes,
      };
    }
    setRecepcion(actual);
  }
  const { recientes } = actual;
  useEffect(() => {
    if (!recientes.size) return;
    // Cuando termina la marca del último en llegar, la de los anteriores ya terminó: se sueltan todos juntos.
    const timer = setTimeout(
      () => setRecepcion(previo => (previo.recientes === recientes ? { ...previo, recientes: new Set() } : previo)),
      LLEGADA_MS,
    );
    return () => clearTimeout(timer);
  }, [recientes]);
  return recientes;
}

const vistoKey = (scope: string) => workspaceStorageKey(`daybook.ticket.talon-visto.v1.${scope}`);

/**
 * True solo la primera vez que esta persona ve `scope` en este navegador (por ejemplo, el talón perforado de un
 * ticket solucionado en el portal). La lectura es pura; la marca de «visto» se guarda después de pintar. Si el
 * navegador no deja guardar (modo privado, almacenamiento bloqueado), se trata como ya visto: mejor quieto que
 * repetido en cada visita.
 */
export function usePrimeraVista(scope: string): boolean {
  const [primera] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(vistoKey(scope)) === null;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(vistoKey(scope), '1');
    } catch {
      // Sin almacenamiento la animación simplemente no se recuerda.
    }
  }, [scope]);
  return primera;
}
