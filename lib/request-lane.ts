/**
 * F6 r2, punto 5 (revisión F6 r1, I-1): una cola de una sola solicitud a la vez, para lecturas caras que se piden
 * desde la interfaz (el balance mensual de «Mensual» y de «Mi desempeño»).
 *
 * - **Una a la vez.** Mientras una solicitud está en curso no sale otra. Cortar un fetch en el navegador no detiene la
 *   consulta en el servidor, así que la cola no aborta lo que corre cuando cambia lo pedido: espera su respuesta y
 *   recién entonces manda lo siguiente.
 * - **Solo la última.** Cada vista (`owner`) tiene a lo sumo un deseo pendiente; uno nuevo reemplaza al anterior, así
 *   que tres cambios durante una solicitud producen una sola más, no tres.
 * - **Sin repetir.** Pedir la misma clave que ya está en curso para la misma vista no manda otra: la respuesta en curso
 *   le llega a ella (así también el doble montaje de React en desarrollo hace una sola solicitud).
 * - **Espera.** `delayMs` retrasa la salida (el selector de meses); otro deseo de la misma vista reinicia la espera.
 * - **Al salir de la vista** (`release`) se descarta lo pendiente y la respuesta en curso ya no se entrega a nadie. Una
 *   respuesta solo llega a la vista que la pidió: otra vista, de otra cuenta, nunca la recibe.
 * - **Plazo.** Una solicitud que no responde en `timeoutMs` se aborta, se entrega como error y libera la cola; si su
 *   respuesta llega después, se ignora.
 */
export const REQUEST_LANE_TIMEOUT_MESSAGE = 'La consulta tardó demasiado. Intenta de nuevo en un momento.';

export type LaneOutcome<T> = { key: string; data: T } | { key: string; error: unknown };

export type LaneRequest<T> = {
  key: string;
  delayMs: number;
  run: (signal: AbortSignal) => Promise<T>;
  deliver: (outcome: LaneOutcome<T>) => void;
};

export type LaneTimers = { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };

const browserTimers: LaneTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

type Pending<T> = LaneRequest<T> & { timer: unknown; ready: boolean };
type Flight<T> = { owner: object; key: string; deliver: LaneRequest<T>['deliver'] | null; timer: unknown };

export function createRequestLane<T>({
  timeoutMs,
  timers = browserTimers,
}: {
  timeoutMs: number;
  timers?: LaneTimers;
}) {
  // Insertion order is the turn: an owner whose wait ends goes to the back.
  const pending = new Map<object, Pending<T>>();
  let running: Flight<T> | null = null;

  const drop = (owner: object) => {
    const wish = pending.get(owner);
    if (!wish) return;
    if (!wish.ready) timers.clear(wish.timer);
    pending.delete(owner);
  };

  const finish = (flight: Flight<T>, outcome: LaneOutcome<T>) => {
    if (running !== flight) return; // Already finished by its deadline: a late answer is ignored.
    timers.clear(flight.timer);
    running = null;
    flight.deliver?.(outcome);
    pump();
  };

  const pump = () => {
    if (running) return;
    const next = [...pending].find(([, wish]) => wish.ready);
    if (!next) return;
    const [owner, wish] = next;
    pending.delete(owner);
    const controller = new AbortController();
    const flight: Flight<T> = { owner, key: wish.key, deliver: wish.deliver, timer: null };
    running = flight;
    flight.timer = timers.set(() => {
      controller.abort();
      finish(flight, { key: flight.key, error: new Error(REQUEST_LANE_TIMEOUT_MESSAGE) });
    }, timeoutMs);
    let started: Promise<T>;
    try {
      started = wish.run(controller.signal);
    } catch (error) {
      started = Promise.reject(error);
    }
    started.then(
      data => finish(flight, { key: flight.key, data }),
      error => finish(flight, { key: flight.key, error }),
    );
  };

  return {
    want(owner: object, request: LaneRequest<T>) {
      drop(owner);
      if (running?.owner === owner && running.key === request.key) {
        running.deliver = request.deliver;
        return;
      }
      // The owner moved on: what is running for it is no longer wanted.
      if (running?.owner === owner) running.deliver = null;
      const wish: Pending<T> = { ...request, timer: null, ready: request.delayMs <= 0 };
      pending.set(owner, wish);
      if (wish.ready) return pump();
      wish.timer = timers.set(() => {
        // Re-inserted so the turn follows the end of the wait.
        pending.delete(owner);
        pending.set(owner, { ...wish, ready: true });
        pump();
      }, request.delayMs);
    },
    release(owner: object) {
      drop(owner);
      if (running?.owner === owner) running.deliver = null;
    },
    get busy() {
      return running !== null;
    },
  };
}
