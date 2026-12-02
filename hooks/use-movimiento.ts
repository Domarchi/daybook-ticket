'use client';
// Los ganchos del movimiento de Ticket por dentro (app/adentro.css). Todos distinguen un cambio real de la primera
// pintura: lo que ya estaba al montar no se anima, y nada se anima al escribir, buscar, filtrar ni paginar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

/** Lo que tarda la cascada de @daybook/design (movimiento.css): 180 ms, 30 ms entre filas, hasta la octava. */
const CASCADA_MS = 180 + 7 * 30 + 100;

/**
 * Las filas de la primera carga entran en cascada (`.db-row-in` del paquete): cuando reemplazan al esqueleto, una
 * sola vez por montaje. Devuelve el número de fila de cada ticket de esa carga; al terminar la cascada se vacía.
 * Lo que llega después (paginar, buscar, filtrar, el feed en vivo) no la usa: un ticket nuevo sale impreso.
 * `active` es false mientras la lista no se está pidiendo (otra sección): esa espera no cuenta como carga.
 */
export function useCascada(
  items: readonly { id: number }[],
  loading: boolean,
  active = true,
): ReadonlyMap<number, number> {
  const [cascada, setCascada] = useState<{ hecha: boolean; filas: ReadonlyMap<number, number> }>({
    hecha: false,
    filas: new Map(),
  });
  let actual = cascada;
  if (!cascada.hecha && active && !loading) {
    actual = { hecha: true, filas: new Map(items.map((ticket, index) => [ticket.id, index])) };
    setCascada(actual);
  }
  const { filas } = actual;
  useEffect(() => {
    if (!filas.size) return;
    const timer = setTimeout(() => setCascada(previo => ({ ...previo, filas: new Map() })), CASCADA_MS);
    return () => clearTimeout(timer);
  }, [filas]);
  return filas;
}

/**
 * Mide la pieza que se desliza del paquete (la raya del riel o el fondo de un segmentado) hasta el elemento marcado.
 * Primero pone las variables, después fuerza el cálculo y recién entonces `data-ready`, como pide el contrato de
 * @daybook/design 0.11: así entra deslizándose y nunca hay un cuadro sin marca. Vuelve a medir cuando cambia
 * `activo` y cuando cambia el tamaño de lo que se observa.
 */
function usePiezaDeslizante<T extends HTMLElement>(
  activo: string,
  medir: (pieza: T, contenedor: HTMLElement) => boolean,
  observar: (contenedor: HTMLElement) => Element[],
) {
  const ref = useRef<T>(null);
  const medirRef = useRef(medir);
  const observarRef = useRef(observar);
  useLayoutEffect(() => {
    medirRef.current = medir;
    observarRef.current = observar;
  });
  useLayoutEffect(() => {
    const pieza = ref.current;
    const contenedor = pieza?.parentElement;
    if (!pieza || !contenedor) return;
    const ajustar = () => {
      if (!medirRef.current(pieza, contenedor)) {
        pieza.removeAttribute('data-ready');
        return;
      }
      if (!pieza.hasAttribute('data-ready')) {
        void pieza.offsetHeight; // la pieza toma su lugar antes de poder moverse
        pieza.setAttribute('data-ready', '');
      }
    };
    ajustar();
    if (typeof ResizeObserver === 'undefined') return;
    const observador = new ResizeObserver(ajustar);
    for (const elemento of observarRef.current(contenedor)) observador.observe(elemento);
    return () => observador.disconnect();
  }, [activo]);
  return ref;
}

/**
 * La raya dorada del riel (`.db-rail-marker`, primer hijo de `.db-rail-scroll`). Mide la fila marcada respecto de
 * `.db-rail-scroll`, así cruza de una sección a otra, y observa las tres listas: si una crece (las filas de admin
 * llegan con los datos), vuelve a medir.
 */
export function useRailMarker(activo: string) {
  return usePiezaDeslizante<HTMLSpanElement>(
    activo,
    (pieza, riel) => {
      const fila = riel.querySelector<HTMLElement>('.db-rail-link[aria-current="page"]');
      if (!fila) return false;
      // Nada entre las listas y .db-rail-scroll tiene position: offsetTop ya es respecto del riel.
      pieza.style.setProperty('--db-rail-marker-y', `${fila.offsetTop}px`);
      pieza.style.setProperty('--db-rail-marker-h', `${fila.offsetHeight}px`);
      return true;
    },
    riel => [riel, ...riel.querySelectorAll('.db-rail-nav')],
  );
}

/**
 * El subrayado que se desliza en unas pestañas (`.db-seg` + `.db-seg-thumb--line`): mide la pestaña marcada
 * (`aria-pressed="true"`) respecto del contenedor, que es el que se desplaza en el teléfono.
 */
export function useSegThumb(activo: string) {
  return usePiezaDeslizante<HTMLSpanElement>(
    activo,
    (pieza, grupo) => {
      const opcion = grupo.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!opcion) return false;
      pieza.style.setProperty('--db-seg-x', `${opcion.offsetLeft}px`);
      pieza.style.setProperty('--db-seg-w', `${opcion.offsetWidth}px`);
      return true;
    },
    grupo => [grupo, ...grupo.querySelectorAll('[aria-pressed]')],
  );
}
