/**
 * F6 r2, punto 5 (revisión F6 r1, I-1): el freno de la interfaz para el balance mensual. Una sola solicitud a la vez
 * por pestaña del navegador, con espera tras el selector de meses y sin repetir lo que ya está en curso. La cola es
 * pura y sus relojes se inyectan, así que cada caso se recorre paso a paso.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestLane, REQUEST_LANE_TIMEOUT_MESSAGE, type LaneOutcome } from '../lib/request-lane';

/** Manual clock: timers fire only when the test advances it. */
function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        const id = next++;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clear: (id: unknown) => void timers.delete(id as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at))
        if (timer.at <= now && timers.delete(id)) timer.fn();
    },
    pending: () => timers.size,
  };
}

/** A request the test settles by hand, and a log of every request started. */
function server() {
  const started: { key: string; signal: AbortSignal; resolve: (value: string) => void; reject: (e: Error) => void }[] =
    [];
  return {
    started,
    run: (key: string) => (signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => started.push({ key, signal, resolve, reject })),
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(timeoutMs = 30_000) {
  const time = clock();
  const backend = server();
  const lane = createRequestLane<string>({ timeoutMs, timers: time.timers });
  const want = (owner: object, key: string, delayMs = 0, log: LaneOutcome<string>[] = []) => {
    lane.want(owner, { key, delayMs, run: backend.run(key), deliver: outcome => log.push(outcome) });
    return log;
  };
  return { time, backend, lane, want };
}

test('el selector de meses espera: tres cambios seguidos hacen una sola solicitud, la del último', async () => {
  const { time, backend, want } = setup();
  const panel = {};
  const log: LaneOutcome<string>[] = [];
  want(panel, 'months=3', 400, log);
  time.advance(200);
  want(panel, 'months=6', 400, log);
  time.advance(200);
  want(panel, 'months=12', 400, log);
  time.advance(399);
  assert.equal(backend.started.length, 0, 'nada sale antes de que pase la espera');
  time.advance(1);
  assert.deepEqual(
    backend.started.map(item => item.key),
    ['months=12'],
  );
  backend.started[0].resolve('doce');
  await flush();
  assert.deepEqual(log, [{ key: 'months=12', data: 'doce' }]);
});

test('con una solicitud en curso no sale otra: al terminar sale solo la última pedida', async () => {
  const { backend, lane, want } = setup();
  const panel = {};
  const log: LaneOutcome<string>[] = [];
  want(panel, 'months=6', 0, log);
  assert.equal(backend.started.length, 1);
  assert.equal(lane.busy, true);
  // «Actualizar» and the selector while the first is still running: none of them leaves yet.
  want(panel, 'months=12', 0, log);
  want(panel, 'months=3', 0, log);
  assert.equal(backend.started.length, 1, 'una sola en curso');
  backend.started[0].resolve('seis');
  await flush();
  // The first one's answer is no longer wanted by the panel: not delivered. Only the last wish (3) goes out.
  assert.deepEqual(
    backend.started.map(item => item.key),
    ['months=6', 'months=3'],
  );
  assert.equal(backend.started[0].signal.aborted, false, 'la que estaba en curso no se corta: el servidor la termina');
  backend.started[1].resolve('tres');
  await flush();
  assert.deepEqual(log, [{ key: 'months=3', data: 'tres' }]);
  assert.equal(lane.busy, false);
});

test('pedir lo mismo que ya está en curso no lo repite (también el doble montaje de React)', async () => {
  const { backend, lane, want } = setup();
  const panel = {};
  const first: LaneOutcome<string>[] = [];
  const second: LaneOutcome<string>[] = [];
  want(panel, 'months=6', 0, first);
  // StrictMode: cleanup (release) and the effect again, same panel and same key.
  lane.release(panel);
  want(panel, 'months=6', 0, second);
  // A round trip 6 → 12 → 6 while 6 is running ends wanting what is already running.
  want(panel, 'months=12', 0, second);
  want(panel, 'months=6', 0, second);
  assert.equal(backend.started.length, 1);
  backend.started[0].resolve('seis');
  await flush();
  assert.equal(backend.started.length, 1, 'no sale una segunda');
  assert.deepEqual(first, [], 'la respuesta va al último que la pidió, una vez');
  assert.deepEqual(second, [{ key: 'months=6', data: 'seis' }]);
});

test('al salir de la vista nada se entrega ni sale después: lo pendiente se descarta', async () => {
  const { time, backend, lane, want } = setup();
  const panel = {};
  const log: LaneOutcome<string>[] = [];
  want(panel, 'months=6', 0, log);
  want(panel, 'months=12', 400, log);
  lane.release(panel);
  time.advance(1000);
  backend.started[0].resolve('seis');
  await flush();
  assert.deepEqual(
    backend.started.map(item => item.key),
    ['months=6'],
  );
  assert.deepEqual(log, []);
  assert.equal(lane.busy, false);
  assert.equal(time.pending(), 0, 'sin relojes colgando');
});

test('cambio de cuenta: la nueva vista espera a la anterior y nunca recibe su respuesta', async () => {
  const { backend, lane, want } = setup();
  const before = {};
  const after = {};
  const beforeLog = want(before, 'member=x:months=6');
  lane.release(before);
  const afterLog = want(after, 'member=y:months=6');
  assert.equal(backend.started.length, 1, 'la de la cuenta nueva espera su turno');
  backend.started[0].resolve('datos de x');
  await flush();
  assert.deepEqual(beforeLog, []);
  assert.deepEqual(afterLog, [], 'lo de x no llega a y');
  assert.deepEqual(
    backend.started.map(item => item.key),
    ['member=x:months=6', 'member=y:months=6'],
  );
  backend.started[1].resolve('datos de y');
  await flush();
  assert.deepEqual(afterLog, [{ key: 'member=y:months=6', data: 'datos de y' }]);
});

test('dos vistas montadas a la vez se turnan, cada una con su respuesta', async () => {
  const { backend, want } = setup();
  const team = want({}, 'team');
  const self = want({}, 'self');
  assert.equal(backend.started.length, 1);
  backend.started[0].resolve('equipo');
  await flush();
  assert.equal(backend.started.length, 2);
  backend.started[1].resolve('propio');
  await flush();
  assert.deepEqual(team, [{ key: 'team', data: 'equipo' }]);
  assert.deepEqual(self, [{ key: 'self', data: 'propio' }]);
});

test('un error libera la cola y se entrega como error', async () => {
  const { backend, lane, want } = setup();
  const panel = {};
  const log = want(panel, 'months=6');
  backend.started[0].reject(new Error('503'));
  await flush();
  assert.equal(lane.busy, false);
  assert.equal(log.length, 1);
  assert.equal((log[0] as { error: Error }).error.message, '503');
  want(panel, 'months=6', 0, log);
  assert.equal(backend.started.length, 2, 'Reintentar sale enseguida');
});

test('una solicitud colgada se corta al vencer el plazo y no bloquea la cola para siempre', async () => {
  const { time, backend, lane, want } = setup(30_000);
  const panel = {};
  const log = want(panel, 'months=12');
  const later = want({}, 'otra');
  time.advance(29_999);
  assert.equal(backend.started.length, 1);
  time.advance(1);
  assert.equal(backend.started[0].signal.aborted, true);
  assert.equal(log.length, 1);
  assert.equal((log[0] as { error: Error }).error.message, REQUEST_LANE_TIMEOUT_MESSAGE);
  assert.equal(backend.started.length, 2, 'la siguiente sale al vencer el plazo');
  // The hung answer arriving late is ignored.
  backend.started[0].resolve('tarde');
  await flush();
  assert.equal(log.length, 1);
  backend.started[1].resolve('ok');
  await flush();
  assert.deepEqual(later, [{ key: 'otra', data: 'ok' }]);
  assert.equal(lane.busy, false);
});
