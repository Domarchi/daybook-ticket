// El talón perforado: el número siempre con cuatro dígitos, el último atendido sale de los tickets reales y el
// tiempo abierto se dice corto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ticketDigits, ticketNumber } from '../lib/ticket-number';
import { elapsedLabel, lastAttendedId } from '../lib/ticket-talon';
import { PunchedTicket, TicketDispenser, TicketStub, TicketStubPattern } from '../app/talon';

test('el número del ticket tiene siempre cuatro dígitos y conserva los que sobran', () => {
  assert.equal(ticketNumber(42), '#0042');
  assert.equal(ticketNumber(7), '#0007');
  assert.equal(ticketNumber(1234), '#1234');
  assert.equal(ticketNumber(12345), '#12345');
  assert.equal(ticketDigits(42), '0042');
});

test('el último atendido es el ticket terminado que cambió último', () => {
  const tickets = [
    { id: 41, status: 'resolved', updatedAt: '2026-11-29T10:00:00Z' },
    { id: 43, status: 'open', updatedAt: '2026-11-30T12:00:00Z' },
    { id: 42, status: 'closed', updatedAt: '2026-11-30T09:40:00Z' },
    { id: 44, status: 'pending', updatedAt: '2026-11-30T13:00:00Z' },
  ];
  assert.equal(lastAttendedId(tickets), 42);
  assert.equal(lastAttendedId(tickets.filter(ticket => ticket.id !== 42 && ticket.id !== 41)), null);
  assert.equal(lastAttendedId([]), null);
  assert.equal(lastAttendedId([{ id: 9, status: 'resolved', updatedAt: 'no es fecha' }]), null);
});

test('el tiempo abierto se dice corto', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  assert.equal(elapsedLabel('2026-11-30T11:59:40Z', now), 'menos de 1 min');
  assert.equal(elapsedLabel('2026-11-30T11:48:00Z', now), '12 min');
  assert.equal(elapsedLabel('2026-11-30T08:40:00Z', now), '3 h 20 min');
  assert.equal(elapsedLabel('2026-11-30T09:00:00Z', now), '3 h');
  assert.equal(elapsedLabel('2026-11-28T08:00:00Z', now), '2 d 4 h');
  assert.equal(elapsedLabel('2026-11-28T12:00:00Z', now), '2 d');
  assert.equal(elapsedLabel('2026-12-01T12:00:00Z', now), 'menos de 1 min', 'un reloj adelantado no da negativos');
  assert.equal(elapsedLabel('', now), '');
});

test('los dibujos esconden sus formas al lector de pantalla y dejan el texto a la vista', () => {
  const stub = renderToStaticMarkup(createElement(TicketStub, { id: 42, punched: true }));
  assert.match(stub, />#0042</);
  assert.match(stub, /class="talon-hueco" aria-hidden="true"/);
  const open = renderToStaticMarkup(createElement(TicketStub, { id: 43, punched: false }));
  assert.doesNotMatch(open, /talon-hueco/, 'sin rombo mientras no está solucionado');

  const punched = renderToStaticMarkup(
    createElement(PunchedTicket, { id: 42, subject: 'Radio sin señal', meta: 'Soporte · 3 h', after: 'Solucionado' }),
  );
  assert.match(punched, /#0042/);
  assert.match(punched, /Radio sin señal/);
  assert.match(punched, /Solucionado/);
  assert.doesNotMatch(punched, /talon--play/, 'quieto si no se pide la animación');

  const dispenser = renderToStaticMarkup(createElement(TicketDispenser, { number: 42 }));
  assert.match(dispenser, /<svg[^>]*aria-hidden="true"/);
  assert.match(dispenser, />0042</);
  assert.doesNotMatch(
    renderToStaticMarkup(createElement(TicketDispenser, {})),
    /<text/,
    'sin número real la pantalla queda vacía',
  );
  assert.match(renderToStaticMarkup(createElement(TicketDispenser, { printing: true })), /talon-imprime/);

  assert.match(
    renderToStaticMarkup(createElement(TicketStubPattern)),
    /<svg[^>]*aria-hidden="true"[^>]*focusable="false"[^>]*>[\s\S]*<pattern/,
  );
  const entrega = renderToStaticMarkup(createElement(TicketDispenser, { number: 42, dispensing: true }));
  assert.match(entrega, />#0042</, 'el dispensador del acceso muestra el número con su almohadilla');
  assert.doesNotMatch(entrega, /talon-d-rombo/, 'el talón recién sacado no está perforado');
});

test('los dibujos solo usan colores del paquete de diseño', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (file: string) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  // El talón y el mesón del acceso. En las hojas no cabe ningún hexadecimal; en el código, ninguno de seis cifras
  // (los números de ticket como #0042 sí).
  // También el movimiento de Ticket por dentro (app/adentro.css y sus ganchos y cuentas).
  for (const sheet of ['app/talon.css', 'app/meson.css', 'app/adentro.css'])
    assert.doesNotMatch(await read(sheet), /#[0-9a-f]{3,8}\b/i, `${sheet} sin hexadecimales`);
  for (const code of [
    'app/talon.tsx',
    'app/meson.tsx',
    'lib/ticket-meson.ts',
    'hooks/use-movimiento.ts',
    'lib/ticket-plazo.ts',
    'lib/ticket-llegadas.ts',
  ])
    assert.doesNotMatch(await read(code), /#[0-9a-f]{6}\b/i, `${code} sin hexadecimales`);
  const css = await read('app/talon.css');
  assert.match(css, /--talon-oro: var\(--db-brand\)/);
  assert.match(css, /--talon-oro: var\(--db-rail-indicator\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('el equipo y el portal usan un solo juego de colores de estado, del paquete de diseño', async () => {
  const { readFile } = await import('node:fs/promises');
  const sheets = ['app/globals.css', 'app/client-portal.css', 'app/evolution-theme.css'];
  const rules: string[] = [];
  for (const sheet of sheets) {
    const css = await readFile(new URL(`../${sheet}`, import.meta.url), 'utf8');
    rules.push(...(css.match(/[^{}]*\.status\.(?:open|pending|resolved|closed)[^{}]*\{[^}]*\}/g) ?? []));
  }
  assert.equal(rules.length, 4, 'una regla por estado, en globals.css');
  for (const rule of rules) assert.doesNotMatch(rule, /#[0-9a-f]{3,8}\b/i, rule);
  assert.ok(rules.some(rule => /\.status\.open\{color:var\(--db-info\);background:var\(--db-info-soft\)\}/.test(rule)));
  assert.ok(rules.some(rule => /\.status\.pending\{color:var\(--db-warning\)/.test(rule)));
  assert.ok(rules.some(rule => /\.status\.resolved\{color:var\(--db-success\)/.test(rule)));
});

test('Métricas tiene su propio ícono en el riel, distinto del de Informes', async () => {
  const { readFile } = await import('node:fs/promises');
  const sidebar = await readFile(new URL('../app/desk-parts/sidebar.tsx', import.meta.url), 'utf8');
  const icon = (view: string) => sidebar.match(new RegExp(`view="${view}"[^>]*icon=\\{<(\\w+) />\\}`))?.[1];
  assert.equal(icon('metrics'), 'BarChart3');
  assert.equal(icon('reports'), 'Activity');
});
