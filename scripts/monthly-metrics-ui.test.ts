/**
 * F6 — Pantallas del balance mensual: la pestaña «Mensual» de Métricas del equipo, la vista «Mi desempeño» del agente
 * y el gráfico SVG propio (sin bibliotecas). La geometría del gráfico es pura y se prueba aquí; el recorrido en el
 * navegador (claro, oscuro y teléfono) está en e2e/tests/desk.spec.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DESK_VIEWS, deskQuery, parseDeskLocation } from '../lib/desk-url';
import { chartDescription, monthLabel, monthlyChartGeometry, niceMax } from '../lib/monthly-chart';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('la escala del gráfico es redonda y un rango sin datos no divide por cero', () => {
  assert.deepEqual([0, 1, 2, 3, 7, 10, 11, 48, 120].map(niceMax), [1, 1, 2, 5, 10, 10, 20, 50, 200]);
  const empty = monthlyChartGeometry({
    width: 640,
    height: 220,
    first: [0, 0, 0],
    second: [0, 0, 0],
    sla: [null, null, null],
  });
  assert.equal(empty.max, 1);
  assert.equal(empty.path, '', 'sin resoluciones medidas no hay línea de SLA');
  for (const month of empty.months) {
    assert.equal(month.first.height, 0);
    assert.equal(month.second.height, 0);
    assert.equal(month.sla, null);
    for (const value of [month.center, month.first.x, month.first.y, month.second.x, month.second.y])
      assert.ok(Number.isFinite(value));
  }
});

test('las barras y la línea del SLA quedan dentro del área y un mes sin medición corta la línea', () => {
  const chart = monthlyChartGeometry({
    width: 640,
    height: 220,
    first: [4, 10, 0, 6],
    second: [2, 8, 1, 6],
    sla: [50, 100, null, 0],
  });
  assert.equal(chart.max, 10);
  const tallest = chart.months[1].first;
  assert.equal(Math.round(tallest.y), Math.round(chart.bottom - chart.plotHeight));
  assert.equal(Math.round(tallest.height), Math.round(chart.plotHeight));
  // 100 % at the top of the plot, 0 % on its floor.
  assert.equal(Math.round(chart.months[1].sla!.y), Math.round(chart.bottom - chart.plotHeight));
  assert.equal(Math.round(chart.months[3].sla!.y), Math.round(chart.bottom));
  // Two pieces: the first two months, then the fourth alone (the third has no measured resolution).
  assert.equal(chart.path.match(/M/g)?.length, 2);
  assert.equal(chart.path.match(/L/g)?.length, 1);
  // The two bars of a month sit side by side around its centre, without overlapping.
  for (const month of chart.months) assert.ok(month.first.x + month.first.width <= month.second.x);
  assert.ok(chart.months.at(-1)!.second.x + chart.months.at(-1)!.second.width <= 640);
});

test('en el teléfono los rótulos de los meses se espacian y el último mes siempre lleva el suyo', () => {
  const twelve = Array.from({ length: 12 }, () => 1);
  const phone = monthlyChartGeometry({ width: 320, height: 220, first: twelve, second: twelve, sla: twelve });
  assert.ok(phone.labelEvery > 1);
  const labelled = phone.months.filter(month => month.label);
  assert.equal(phone.months.at(-1)!.label, true);
  assert.ok(labelled.length < 12);
  const desktop = monthlyChartGeometry({ width: 900, height: 220, first: twelve, second: twelve, sla: twelve });
  assert.equal(desktop.labelEvery, 1);
});

test('la descripción del gráfico lo dice en palabras, mes por mes', () => {
  assert.equal(monthLabel('2026-11'), 'noviembre de 2026');
  assert.equal(monthLabel('2026-11', 'short'), 'nov');
  const text = chartDescription(
    ['2026-10', '2026-11'],
    { label: 'Creados', values: [3, 5] },
    { label: 'Resueltos', values: [2, 4] },
    [50, null],
  );
  assert.equal(
    text,
    'Creados y resueltos por mes, con el cumplimiento del SLA. octubre de 2026: 3 creados, 2 resueltos, SLA 50 %. noviembre de 2026: 5 creados, 4 resueltos, SLA sin resoluciones medidas.',
  );
});

test('«Mensual» es una pestaña de Métricas del equipo, con su gráfico accesible y tablas equivalentes', () => {
  const metrics = read('app/agent-metrics.tsx');
  // Pressed buttons in a named group, the pattern of the inbox's queue tabs and of the Resumen's scope.
  assert.match(metrics, /role="group" aria-label="Vista de las métricas"/);
  assert.match(metrics, /\['period', 'Período'\],\s*\['monthly', 'Mensual'\]/);
  assert.match(metrics, /aria-pressed=\{value === key\}/);
  assert.match(metrics, /<MonthlyMetricsPanel[^>]*scope="team"/);
  // The period tab keeps its filters when the person comes back to it.
  assert.match(metrics, /const \[filters, setFilters\] = useState\(/);
  const panel = read('app/monthly-metrics.tsx');
  assert.match(panel, /role="img"/);
  // m-1: the name is the title only; the month-by-month text is the description, not part of the name.
  assert.match(panel, /aria-labelledby=\{`\$\{id\}-title`\}\s+aria-describedby=\{`\$\{id\}-desc`\}/);
  assert.doesNotMatch(panel, /aria-labelledby=\{`[^`]*-desc[^`]*`\}/);
  assert.match(panel, /<title id=\{`\$\{id\}-title`\}>/);
  assert.match(panel, /<desc id=\{`\$\{id\}-desc`\}>/);
  // m-2: the tables' captions are outside the frame that scrolls sideways (a <caption> is as wide as its 640 px
  // table and was cut on a phone). Each still names its table.
  assert.doesNotMatch(panel, /<caption/);
  for (const [name, text] of [
    ['months', 'Balance por mes'],
    ['people', '\\{team'],
  ]) {
    const caption = `\\$\\{captions\\}-${name}`;
    assert.match(panel, new RegExp(`<table className="monthly-table" aria-labelledby=\\{\`${caption}\`\\}>`));
    assert.match(
      panel,
      new RegExp(`</table>\\s*</div>\\s*<p className="monthly-table-caption" id=\\{\`${caption}\`\\}>\\s*${text}`),
    );
  }
  assert.match(
    read('app/monthly-metrics.css'),
    /\.monthly-table-caption\{margin:0;padding:16px 20px;color:var\(--db-text-muted\);font-size:var\(--db-text-caption\);line-height:1\.5;overflow-wrap:anywhere\}/,
  );
  assert.match(panel, /<th scope="col">Días con actividad<\/th>/);
  // Own SVG: no chart library anywhere in the panel.
  for (const line of panel.split('\n').filter(item => item.startsWith('import ')))
    assert.match(line, /^import (.+ from )?'(react|lucide-react|@\/lib\/[a-z-]+|\.\/[a-z-]+(\.css)?)';$/, line);
  // No ranking: the rows keep the server's order (by name), never re-sorted by a figure.
  assert.doesNotMatch(panel, /\.sort\(/);
  assert.match(panel, /`\/api\/metrics\/monthly\?\$\{query\}`/);
  const css = read('app/monthly-metrics.css');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'solo tokens: el gráfico sigue al tema claro y oscuro');
  assert.match(css, /\.monthly-chart \.bar-first\{fill:var\(--db-info\)\}/);
  assert.match(css, /\.monthly-chart \.sla-line\{[^}]*stroke:var\(--db-success\)/);
});

test('en «Mensual» no se muestra el panel de Satisfacción, que es del período (m-5)', () => {
  // Section view hands the panel to Métricas del equipo, which shows it only under «Período».
  const section = read('app/desk-parts/section-view.tsx');
  assert.match(
    section,
    /<AgentMetricsPanel\s+key=\{data\.viewer!\.id\}\s+memberId=\{data\.viewer!\.id\}\s+companies=\{data\.companies\}\s+periodOnly=\{\s*<SatisfactionReportPanel/,
  );
  assert.equal(section.match(/<SatisfactionReportPanel/g)?.length, 1);
  // Hidden, not unmounted: its own filters are as they were when the person comes back to «Período».
  const metrics = read('app/agent-metrics.tsx');
  assert.match(
    metrics,
    /<div className="metrics-period-only" hidden=\{tab === 'monthly'\}>\s*\{periodOnly\}\s*<\/div>/,
  );
  assert.match(read('app/monthly-metrics.css'), /\.metrics-period-only:not\(\[hidden\]\)\{display:contents\}/);
});

test('bajo 1024 px las tablas mensuales dejan libre a su derecha el ancho de Bita (m-3)', () => {
  const css = read('app/monthly-metrics.css');
  // The last column ends left of the round button when the table is scrolled to its end, like «Prioridad alta».
  assert.match(
    css,
    /@media\(max-width:1023px\)\{body:has\(\.bita-launcher\) \.monthly-table :is\(th,td\):last-child\{padding-inline-end:calc\(var\(--bita-launcher-height\) \+ var\(--db-space-3\) \+ 15px\)\}\}/,
  );
  // The bottom of the page already keeps the button's room (bita.css), for every view.
  assert.match(
    read('app/bita.css'),
    /body:has\(\.bita-launcher, \.bita-panel\) \.content \{\s*padding-bottom: calc\(var\(--bita-launcher-bottom\) \+ var\(--bita-launcher-height\) \+ 24px\);/,
  );
});

test('«Mensual» y «Mi desempeño» piden por una sola cola, con espera en el selector de meses (I-1, punto 5)', () => {
  const panel = read('app/monthly-metrics.tsx');
  // One lane for the module: the team tab and the self view share it, so a browser tab sends one balance at a time.
  assert.match(
    panel,
    /^const monthlyLane = createRequestLane<MonthlyMetricsReport>\(\{ timeoutMs: MONTHLY_TIMEOUT_MS \}\);$/m,
  );
  assert.match(panel, /monthlyLane\.want\(owner, \{/);
  assert.match(panel, /return \(\) => monthlyLane\.release\(owner\);/);
  // The selector waits; the first load, «Actualizar» and «Reintentar» leave at once.
  assert.match(panel, /const MONTHS_DEBOUNCE_MS = 400;/);
  assert.match(panel, /delayMs: debounceNext\.current \? MONTHS_DEBOUNCE_MS : 0/);
  assert.match(panel, /onChange=\{event => \{\s*debounceNext\.current = true;\s*setMonths\(event\.target\.value\);/);
  // No request of its own outside the lane, and nothing aborts a running one when the selection changes.
  assert.equal(panel.match(/daybookFetch\(/g)?.length, 1);
  assert.doesNotMatch(panel, /new AbortController\(\)/);
});

test('el agente tiene «Mi desempeño» en su menú, con solo sus datos', () => {
  assert.ok((DESK_VIEWS as readonly string[]).includes('performance'));
  assert.equal(parseDeskLocation(new URLSearchParams(deskQuery({ view: 'performance' }))).view, 'performance');
  const sidebar = read('app/desk-parts/sidebar.tsx');
  assert.match(
    sidebar,
    /\{data\.viewer\?\.role === 'agent' && \(\s*<RailLink view="performance" current=\{view\} go=\{go\} icon=\{<TrendingUp \/>\} label="Mi desempeño" \/>\s*\)\}/,
  );
  assert.match(read('app/desk-parts/shared.tsx'), /performance: 'Mi desempeño',/);
  const section = read('app/desk-parts/section-view.tsx');
  assert.match(
    section,
    /view === 'performance' \? \(\s*<MonthlyMetricsPanel key=\{data\.viewer!\.id\} memberId=\{data\.viewer!\.id\} scope="self" \/>/,
  );
  // The self view asks for the viewer's own row: memberId is the viewer, and the server ignores any other for an agent.
  const panel = read('app/monthly-metrics.tsx');
  assert.match(panel, /if \(scope === 'self' && memberId\) params\.set\('memberId', memberId\);/);
  assert.match(panel, /<h1>\{self \? 'Mi desempeño' : 'Métricas del equipo'\}<\/h1>/);
});
