// Ticket por dentro: el plazo como barra, el ticket que llega impreso y lo que no se anima en la primera pintura.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PLAZO_CERCA, plazoConsumido, plazoDelTicket, plazoTexto } from '../lib/ticket-plazo';
import { LLEGADAS_MAX, LLEGADA_HOLGURA_MS, ticketsLlegados } from '../lib/ticket-llegadas';
import { TicketStub } from '../app/talon';
import { AssigneeBadge, Cifra, Status } from '../app/desk-parts/shared';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const H = 3_600_000;
const inicio = '2026-12-02T08:00:00Z';
const vence = '2026-12-02T16:00:00Z';
const at = (horas: number) => Date.parse(inicio) + horas * H;

test('el plazo consumido es la parte que pasó, con su tramo: verde, ámbar desde el 75 % y rojo al vencer', () => {
  assert.deepEqual(plazoConsumido(inicio, vence, at(0)), { fraccion: 0, tramo: 'a-tiempo' });
  assert.deepEqual(plazoConsumido(inicio, vence, at(3)), { fraccion: 0.375, tramo: 'a-tiempo' });
  assert.equal(plazoConsumido(inicio, vence, at(5.9))?.tramo, 'a-tiempo');
  assert.deepEqual(plazoConsumido(inicio, vence, at(8 * PLAZO_CERCA)), { fraccion: 0.75, tramo: 'cerca' });
  assert.deepEqual(plazoConsumido(inicio, vence, at(8)), { fraccion: 1, tramo: 'vencido' });
  assert.deepEqual(plazoConsumido(inicio, vence, at(30)), { fraccion: 1, tramo: 'vencido' }, 'no pasa del 100 %');
  assert.deepEqual(plazoConsumido(inicio, vence, at(-2)), { fraccion: 0, tramo: 'a-tiempo' }, 'un reloj atrasado');
  assert.equal(plazoConsumido(vence, inicio, at(1)), null, 'vence antes de empezar');
  assert.equal(plazoConsumido('no es fecha', vence, at(1)), null);
});

test('el plazo se dice corto: cuánto queda o hace cuánto venció', () => {
  assert.equal(plazoTexto(vence, at(3)), 'Quedan 5 h');
  assert.equal(plazoTexto(vence, at(7.5)), 'Quedan 30 min');
  assert.equal(plazoTexto(vence, at(8)), 'Vence ahora');
  assert.equal(plazoTexto(vence, at(8.25)), 'Vencido hace 15 min');
  assert.equal(plazoTexto(vence, at(10)), 'Vencido hace 2 h');
  assert.equal(plazoTexto(vence, at(8 + 72)), 'Vencido hace 3 d');
  assert.equal(plazoTexto(vence, at(8 - 47)), 'Quedan 47 h');
  assert.equal(plazoTexto(vence, at(8 - 50)), 'Quedan 2 d');
  assert.equal(plazoTexto('', at(1)), '');
});

test('la tarjeta del plazo: un ticket terminado dice «Completado» y no lleva barra', () => {
  const ticket = { status: 'open' as const, createdAt: inicio, dueAt: vence, slaStartedAt: null };
  assert.deepEqual(plazoDelTicket(ticket, at(7)), {
    texto: 'Quedan 1 h',
    barra: { fraccion: 0.875, tramo: 'cerca' },
    vencido: false,
  });
  assert.equal(plazoDelTicket(ticket, at(9)).vencido, true);
  assert.deepEqual(plazoDelTicket({ ...ticket, status: 'resolved' }, at(9)), {
    texto: 'Completado',
    barra: null,
    vencido: false,
  });
  // Con la política de servicio, el plazo corre desde que empezó a contar, no desde la creación.
  const conPolitica = { ...ticket, slaStartedAt: '2026-12-02T12:00:00Z' };
  assert.equal(plazoDelTicket(conPolitica, at(6)).barra?.fraccion, 0.5);
});

test('llega un ticket nuevo de la misma vista; lo viejo, lo ya visto y las cargas masivas no cuentan', () => {
  const abierta = Date.parse('2026-12-02T12:00:00Z');
  const conocidos = new Set([1, 2]);
  const items = [
    { id: 3, createdAt: '2026-12-02T12:05:00Z' },
    { id: 1, createdAt: '2026-12-02T09:00:00Z' },
    { id: 2, createdAt: '2026-12-02T12:06:00Z' },
    // Venía de la página siguiente: no es nuevo, solo subió.
    { id: 4, createdAt: '2026-11-30T10:00:00Z' },
  ];
  assert.deepEqual(ticketsLlegados(conocidos, items, abierta), [3]);
  // Un reloj del navegador algo adelantado no lo deja fuera.
  const justo = new Date(abierta - LLEGADA_HOLGURA_MS + 1000).toISOString();
  assert.deepEqual(ticketsLlegados(conocidos, [{ id: 5, createdAt: justo }], abierta), [5]);
  const muchos = Array.from({ length: LLEGADAS_MAX + 1 }, (_, i) => ({
    id: 10 + i,
    createdAt: '2026-12-02T12:05:00Z',
  }));
  assert.deepEqual(ticketsLlegados(conocidos, muchos, abierta), [], 'cargar ejemplos no imprime diez filas');
  assert.deepEqual(ticketsLlegados(conocidos, [{ id: 6, createdAt: 'no es fecha' }], abierta), []);
});

test('en la primera pintura nada se sella ni entra', () => {
  const status = renderToStaticMarkup(createElement(Status, { ticket: { status: 'resolved', assigneeMemberId: 'a' } }));
  assert.match(status, /class="status resolved"/);
  assert.doesNotMatch(status, /is-sealed/);
  const badge = renderToStaticMarkup(createElement(AssigneeBadge, { name: 'Rosa Pérez' }));
  assert.match(badge, /class="avatar small"/);
  assert.doesNotMatch(badge, /is-entering/);
  assert.match(renderToStaticMarkup(createElement(AssigneeBadge, { name: '' })), /Sin asignar/);
});

test('el talón chico de la cabecera solo se perfora cuando se pide', () => {
  const quieto = renderToStaticMarkup(createElement(TicketStub, { id: 42, punched: true, mini: true }));
  assert.match(quieto, /class="talon-stub talon-stub--mini is-punched"/);
  assert.match(quieto, />#0042</);
  const perfora = renderToStaticMarkup(createElement(TicketStub, { id: 42, punched: true, mini: true, play: true }));
  assert.match(perfora, /is-playing/);
  const abierto = renderToStaticMarkup(createElement(TicketStub, { id: 42, punched: false, mini: true, play: true }));
  assert.doesNotMatch(abierto, /is-playing|talon-hueco/, 'sin rombo no hay nada que perforar');
});

test('las duraciones son cortas, solo se anima posición, opacidad y trazo, y hay pose para movimiento reducido', async () => {
  const css = await read('app/adentro.css');
  for (const [, ms] of css.matchAll(/(\d+)ms/g)) assert.ok(Number(ms) <= 300, `${ms} ms`);
  for (const [, props] of css.matchAll(/transition:\s*([^;]+);/g))
    for (const part of props.split(','))
      assert.match(part.trim(), /^(opacity|transform|stroke-dashoffset|none)\b/, `transición de «${part.trim()}»`);
  assert.match(css, /@starting-style/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  // La regla global ya no apaga los fundidos cortos del paquete.
  const globals = await read('app/globals.css');
  assert.doesNotMatch(globals, /animation:none!important/);
  assert.doesNotMatch(globals, /transition:none!important/);
});

test('las piezas comunes de @daybook/design 0.11 están conectadas donde corresponde', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(pkg.dependencies['@daybook/design'], 'github:Domarchi/daybook-design#v0.11.0');
  assert.match(await read('app/layout.tsx'), /import '@daybook\/design\/movimiento\.css';/);
  // La raya del riel va primera dentro de .db-rail-scroll, para cruzar de una sección a otra.
  assert.match(
    await read('app/desk-parts/sidebar.tsx'),
    /<div className="db-rail-scroll">\s*<span ref=\{marker\} className="db-rail-marker" aria-hidden="true" \/>/,
  );
  // Las pestañas: el subrayado que se desliza reemplaza al ::after de la pestaña activa.
  const inbox = await read('app/desk-parts/inbox-view.tsx');
  assert.match(
    inbox,
    /className="queue-tabs db-seg"[\s\S]*?className="db-seg-thumb db-seg-thumb--line" aria-hidden="true"/,
  );
  assert.doesNotMatch(await read('app/globals.css'), /\.queue-tabs button\.active:after/);
  // La cascada es de la primera carga; un ticket que llega por el feed sale impreso, no en cascada.
  assert.match(inbox, /cascade\.has\(id\) && !arrived\.has\(id\)/);
});

test('la cifra que cambia va sin clase al montar: no se cuenta desde cero', () => {
  const html = renderToStaticMarkup(createElement(Cifra, { value: 13 }));
  assert.equal(html, '<span class="db-cifra"><span>13</span></span>');
});
