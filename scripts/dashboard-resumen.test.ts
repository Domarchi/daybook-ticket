// Dashboard, parte 1 (pantallas): las tarjetas del Resumen son botones que abren su cola con el mismo número,
// el alcance «Mis tickets» (3 tarjetas, sin «Sin asignar») / «Todo el espacio» (4), el bloque «Prioridad alta», y
// la limpieza: sin «Últimos tickets» ni
// la disponibilidad en el Resumen (queda en Configuración, con acceso directo desde el riel).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ELEVATED_CARD,
  OVERVIEW_CARDS,
  OVERVIEW_SCOPES,
  isOverviewScope,
  overviewCards,
  overviewCount,
  overviewFilters,
} from '../lib/overview-cards';
import { isTicketQueue } from '../lib/ticket-status';
import { isTicketPriorityFilter } from '../lib/ticket-search-query';
import { normalizeTeamFilters } from '../hooks/use-team-filters';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const counts = {
  all: 20,
  active: 12,
  unassigned: 5,
  inProgress: 7,
  resolved: 6,
  closed: 2,
  mine: 4,
  overdue: 3,
  elevated: 4,
  mineInProgress: 2,
  mineResolved: 1,
  mineOverdue: 1,
  mineElevated: 1,
};

test('las 4 tarjetas llevan a las colas existentes, en orden, y el número es el de su cola', () => {
  const routes = OVERVIEW_CARDS.map(card => [card.label, card.queue]);
  assert.deepEqual(routes, [
    ['Sin asignar', 'unassigned'],
    ['En proceso', 'inprogress'],
    ['Solucionados', 'resolved'],
    ['SLA vencido', 'overdue'],
  ]);
  for (const card of [...OVERVIEW_CARDS, ELEVATED_CARD]) assert.ok(isTicketQueue(card.queue), card.queue);
  const workspace = OVERVIEW_CARDS.map(card => overviewCount(counts, card, 'all'));
  assert.deepEqual(workspace, [5, 7, 6, 3]);
  // «Mis tickets»: what is assigned to me.
  const mine = overviewCards('mine').map(card => overviewCount(counts, card, 'mine'));
  assert.deepEqual(mine, [2, 1, 1]);
  assert.equal(overviewCount(counts, ELEVATED_CARD, 'all'), 4);
  assert.equal(overviewCount(counts, ELEVATED_CARD, 'mine'), 1);
  // A feed without the new fields (an older server mid-deploy) reads 0, never NaN.
  assert.equal(overviewCount({ unassigned: 2 }, ELEVATED_CARD, 'all'), 0);
  assert.equal(overviewCount({}, OVERVIEW_CARDS[0], 'all'), 0);
});

test('con «Mis tickets» no hay tarjeta «Sin asignar» (un ticket propio siempre tiene responsable)', () => {
  assert.deepEqual(
    overviewCards('mine').map(card => card.label),
    ['En proceso', 'Solucionados', 'SLA vencido'],
  );
  assert.deepEqual(overviewCards('all'), OVERVIEW_CARDS);
  // Every card left in «Mis tickets» has its own counter: none is a hard-coded 0.
  for (const card of overviewCards('mine')) assert.ok(card.mine, card.label);
  // The view draws the cards of the scope, and a grid of three when «Sin asignar» is not there (no empty slot on
  // the desktop and no orphan on the phone).
  const inbox = read('app/desk-parts/inbox-view.tsx'),
    css = read('app/adentro.css');
  assert.match(inbox, /const cards = overviewCards\(scope\);/);
  assert.match(inbox, /<div className=\{cards\.length === 3 \? 'stats is-three' : 'stats'\}>/);
  assert.match(inbox, /\{cards\.map\(card => \(\s*<Stat/);
  assert.doesNotMatch(inbox, /siempre tienen responsable/, 'sin la explicación del 0');
  assert.match(css, /\.stats\.is-three \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(
    css,
    /@media \(max-width: 1000px\) \{[\s\S]*?\.stats\.is-three > :last-child \{\s*grid-column: 1 \/ -1;\s*\}/,
  );
});

test('el clic deja solo los filtros de la cola: la lista no arrastra filtros guardados que cambien el número', () => {
  for (const card of OVERVIEW_CARDS) {
    assert.deepEqual(overviewFilters(card, 'all', 'member-1'), {
      queue: card.queue,
      priority: 'all',
      department: 'all',
      category: 'all',
      company: 'all',
      agent: 'all',
    });
    assert.equal(overviewFilters(card, 'mine', 'member-1').agent, 'member-1');
  }
  const elevated = overviewFilters(ELEVATED_CARD, 'all', 'member-1');
  assert.deepEqual(elevated, {
    queue: 'open',
    priority: 'elevated',
    department: 'all',
    category: 'all',
    company: 'all',
    agent: 'all',
  });
  assert.ok(isTicketPriorityFilter(elevated.priority));
  assert.equal(overviewFilters(ELEVATED_CARD, 'mine', 'member-1').agent, 'member-1');
});

test('«Ver N tickets en la bandeja»: la pestaña marcada es «Prioridad alta» y sobrevive a la recarga', () => {
  // After a reload the list is still «Prioridad alta» (active only), never «Todos» with «Alta o urgente», which would
  // add solved and closed tickets. Only with priority=elevated: an «open» queue saved alone is the old three-state
  // view and still falls back to «Todos».
  const elevated = overviewFilters(ELEVATED_CARD, 'all', 'member-1');
  assert.deepEqual(normalizeTeamFilters(JSON.parse(JSON.stringify(elevated))), elevated);
  assert.equal(normalizeTeamFilters({ queue: 'open' }).queue, 'all');
  assert.equal(normalizeTeamFilters({ queue: 'open', priority: 'high' }).queue, 'all');
  assert.equal(normalizeTeamFilters({ queue: 'pending', priority: 'elevated' }).queue, 'all');
  // The pressed tab names that list and counts it like every other tab (the whole reach, before other filters):
  // the same number as the «Prioridad alta» of «Todo el espacio».
  const inbox = read('app/desk-parts/inbox-view.tsx');
  assert.match(inbox, /const ELEVATED_TAB = \{ label: 'Prioridad alta', count: 'elevated' \};/);
  assert.match(
    inbox,
    /const extraQueue =\s*queue === ELEVATED_CARD\.queue && priority === ELEVATED_CARD\.priority\s*\? ELEVATED_TAB\s*: Object\.hasOwn\(EXTRA_QUEUES, queue\)\s*\? EXTRA_QUEUES\[queue\]\s*: null;/,
  );
  assert.match(inbox, /<Cifra value=\{counts\[extraQueue\.count\] \?\? 0\} \/>/);
});

test('el alcance tiene dos opciones; «Mi equipo» queda para F4', () => {
  assert.deepEqual(OVERVIEW_SCOPES, [
    { value: 'mine', label: 'Mis tickets' },
    { value: 'all', label: 'Todo el espacio' },
  ]);
  assert.ok(isOverviewScope('mine') && isOverviewScope('all'));
  for (const value of ['team', '', null, 'ALL']) assert.ok(!isOverviewScope(value));
});

test('el Resumen: tarjetas con botón real, alcance con aria-pressed y sin disponibilidad ni «Últimos tickets»', () => {
  const inbox = read('app/desk-parts/inbox-view.tsx'),
    overview = read('app/desk-parts/overview.tsx'),
    shared = read('app/desk-parts/shared.tsx');
  assert.doesNotMatch(inbox, /MyAvailabilityPanel/);
  assert.doesNotMatch(overview, /<h2>Últimos tickets<\/h2>|className="recent-row"|data\.tickets\.slice/);
  assert.match(overview, /Distribución por departamento/);
  assert.doesNotMatch(overview, /Por área/, '«Por área» necesita F1/F2');
  // Every card opens its queue: a real button in the card (shared Stat), with its number and detail described.
  assert.match(inbox, /cards\.map\(card => \(\s*<Stat/);
  assert.match(inbox, /onClick=\{\(\) => openOverviewList\(card\)\}/);
  assert.match(
    shared,
    /<button type="button" className="stat-card-link" onClick=\{onClick\} aria-describedby=\{described\}>/,
  );
  // The scope is a pair of toggle buttons.
  assert.match(inbox, /role="group" aria-label="Alcance del Resumen"/);
  assert.match(inbox, /aria-pressed=\{scope === option\.value\}/);
  // «Prioridad alta» lists real links to each ticket and a link to the filtered inbox.
  assert.match(overview, /<h2 id="prioridad-alta">Prioridad alta<\/h2>/);
  assert.match(overview, /<DeskLink to=\{\{ ticketId: ticket\.id \}\}/);
  assert.match(overview, /onShowAll/);
});

test('la disponibilidad queda en Configuración y el riel tiene el acceso directo', () => {
  const account = read('app/desk-parts/account-view.tsx'),
    sidebar = read('app/desk-parts/sidebar.tsx'),
    desk = read('app/desk.tsx');
  assert.match(
    account,
    /<MyAvailabilityPanel key=\{viewer\.id\} memberId=\{viewer\.id\} headingId=\{AVAILABILITY_HEADING\} \/>/,
  );
  assert.match(account, /const AVAILABILITY_HEADING = 'configuracion-disponibilidad';/);
  assert.match(account, /heading\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(
    sidebar,
    /<button type="button" className="db-rail-link" onClick=\{onOpenAvailability\}>[\s\S]*?Mi disponibilidad<\/span>/,
  );
  assert.match(desk, /onOpenAvailability=\{openAvailability\}/);
});

test('«Mi disponibilidad» mueve el foco una sola vez: la señal se consume y Configuración vuelve a abrir arriba', () => {
  const account = read('app/desk-parts/account-view.tsx'),
    desk = read('app/desk.tsx');
  // The desk hands the view a pending signal and a way to clear it; the signal is cleared, never only grown.
  assert.match(desk, /focusAvailability=\{availabilityFocus\}\s*onAvailabilityFocused=\{consumeAvailabilityFocus\}/);
  assert.match(desk, /const consumeAvailabilityFocus = useCallback\(\(\) => setAvailabilityFocus\(0\), \[\]\);/);
  // The view clears it in the same effect that schedules the focus, before the frame runs: if the view unmounts
  // before that frame, the signal is already gone and the next visit to Configuración does not jump.
  const effect = account.slice(account.indexOf('useEffect(() => {'), account.indexOf('return (\n'));
  assert.match(effect, /if \(!focusAvailability\) return;\s*onAvailabilityFocused\?\.\(\);/);
  // Clearing the signal must not cancel the pending frame (a dependency change runs the cleanup); only leaving
  // the view does.
  assert.doesNotMatch(effect, /\}, \[focusAvailability\]\);/);
  assert.match(account, /useEffect\(\(\) => \(\) => cancelAnimationFrame\(frame\.current\), \[\]\);/);
});

test('las capturas del Resumen no muestran hover ni el botón de Bita sobre «Prioridad alta»', () => {
  const spec = read('e2e/tests/desk.spec.ts');
  const start = spec.indexOf("test('Resumen: cards open their queue");
  const block = spec.slice(start, spec.indexOf('\n  test(', start + 1));
  assert.ok(start > 0 && block.length > 0);
  // Every capture goes through one helper that first moves the pointer off the cards.
  assert.match(
    block,
    /const capture = async \(name: string, fullPage = true\) => \{\s*await page\.mouse\.move\(0, 0\);\s*await page\.screenshot\(\{ path: testInfo\.outputPath\(name\), fullPage \}\);/,
  );
  assert.equal(block.match(/page\.screenshot\(/g)?.length, 1, 'solo el ayudante captura');
  // On the phone, a capture of the screen with «Prioridad alta» at the top, clear of the round button.
  assert.match(block, /await elevated\.evaluate\(el => el\.scrollIntoView\(\{ block: 'start' \}\)\);/);
  assert.match(block, /await capture\('resumen-telefono-prioridad\.png', false\);/);
});

test('estilos del Resumen con tokens del sistema (claro y oscuro), foco visible y 44 px en el alcance', () => {
  const css = read('app/adentro.css');
  for (const rule of ['.overview-scope', '.priority-list', '.priority-row', '.overview-more'])
    assert.ok(css.includes(rule), rule);
  const block = css.slice(css.indexOf('/* ---- Resumen: alcance'), css.indexOf('/* ---- Piezas comunes'));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b/i, 'sin colores sueltos: todo sale de @daybook/design');
  assert.match(block, /:focus-visible/);
  assert.match(block, /min-height: 44px/);
});

test('en el teléfono y la tableta el botón de Bita no tapa el borde derecho de «Prioridad alta»', () => {
  const css = read('app/adentro.css');
  const block = css.slice(css.indexOf('/* ---- Resumen: alcance'), css.indexOf('/* ---- Piezas comunes'));
  // Only while the round launcher exists (below 1024 px, bita.css) and only in «Prioridad alta»: the launcher itself
  // does not move, and no other view changes.
  assert.match(
    block,
    /@media \(max-width: 1023px\) \{\s*body:has\(\.bita-launcher\) \.priority-panel :is\(\.section-head, \.priority-row, \.priority-empty, \.overview-more\) \{\s*padding-inline-end: calc\(var\(--bita-launcher-height\) \+ var\(--db-space-3\)\);\s*\}\s*\}/,
  );
  const bita = read('app/bita.css');
  assert.match(bita, /\.bita-launcher \{\s*position: fixed;\s*right: var\(--space-5\);/);
  assert.match(bita, /@media \(max-width: 750px\) \{[^}]*\}\s*\.bita-launcher \{ right: var\(--space-4\); \}/);
});
