'use client';
import { daybookFetch } from '@/lib/browser-request';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, Clock3, RefreshCw, Users } from 'lucide-react';
import { MONTHLY_DEFAULT_MONTHS, type MonthlyBalance, type MonthlyMetricsReport } from '@/lib/monthly-metrics-model';
import { chartDescription, monthLabel, monthlyChartGeometry, type MonthlyChartSeries } from '@/lib/monthly-chart';
import { createRequestLane } from '@/lib/request-lane';
import { EmptyState, SkeletonTable } from './estados';
import './monthly-metrics.css';

const number = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });
const hours = (value: number | null) => (value === null ? 'Sin datos' : `${number.format(value)} h`);
const percentage = (value: number | null) => (value === null ? 'Sin datos' : `${number.format(value)} %`);
const CHART_HEIGHT = 220;
/** The months selector waits this long before asking: a keyboard going 3 → 6 → 12 asks once, for 12. */
const MONTHS_DEBOUNCE_MS = 400;
/** A balance that does not answer by then is given up, so the lane is never stuck (lib/request-lane.ts). */
const MONTHLY_TIMEOUT_MS = 30_000;
/**
 * I-1 (revisión F6 r1), punto 5: one lane for the whole module, shared by «Mensual» and «Mi desempeño». A browser
 * tab sends one balance at a time; changes made while one is running wait for it and only the last one leaves.
 */
const monthlyLane = createRequestLane<MonthlyMetricsReport>({ timeoutMs: MONTHLY_TIMEOUT_MS });

async function fetchMonthly(query: string, memberId: string | undefined, signal: AbortSignal) {
  const response = await daybookFetch(`/api/metrics/monthly?${query}`, {
    cache: 'no-store',
    signal,
    ...(memberId ? { headers: { 'X-Daybook-Member-Id': memberId } } : {}),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'No se pudo cargar el balance mensual.');
  return value as MonthlyMetricsReport;
}

/** The chart's width follows its frame (desktop or phone), so its text keeps its size instead of shrinking. */
function useFrameWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const frame = ref.current;
    if (!frame || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function MonthlyChart({
  months,
  first,
  second,
  sla,
  title,
}: {
  months: string[];
  first: MonthlyChartSeries;
  second: MonthlyChartSeries;
  sla: (number | null)[];
  title: string;
}) {
  const id = useId();
  const [frame, width] = useFrameWidth();
  const chart = monthlyChartGeometry({ width, height: CHART_HEIGHT, first: first.values, second: second.values, sla });
  const right = width - 44 + 8;
  return (
    <div className="monthly-chart-frame" ref={frame}>
      <svg
        className="monthly-chart"
        width={width}
        height={CHART_HEIGHT}
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        role="img"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-desc`}
      >
        <title id={`${id}-title`}>{title}</title>
        <desc id={`${id}-desc`}>{chartDescription(months, first, second, sla)}</desc>
        {chart.ticks.map(tick => (
          <g key={tick.value}>
            <line className="grid" x1={40} x2={width - 44} y1={tick.y} y2={tick.y} />
            <text className="axis" x={32} y={tick.y + 4} textAnchor="end">
              {tick.value}
            </text>
          </g>
        ))}
        {chart.slaTicks.map(tick => (
          <text key={tick.value} className="axis axis-sla" x={right} y={tick.y + 4}>
            {tick.value} %
          </text>
        ))}
        {chart.months.map((month, index) => (
          <g key={months[index]}>
            <rect className="bar-first" rx={2} {...month.first} />
            <rect className="bar-second" rx={2} {...month.second} />
            {month.label && (
              <text className="axis" x={month.center} y={chart.bottom + 20} textAnchor="middle">
                {monthLabel(months[index], 'short')}
              </text>
            )}
          </g>
        ))}
        {chart.path && <path className="sla-line" d={chart.path} />}
        {chart.months.map((month, index) =>
          month.sla ? <circle key={months[index]} className="sla-dot" cx={month.sla.x} cy={month.sla.y} r={4} /> : null,
        )}
      </svg>
      <ul className="monthly-legend">
        <li>
          <span className="swatch first" aria-hidden="true" />
          {first.label}
        </li>
        <li>
          <span className="swatch second" aria-hidden="true" />
          {second.label}
        </li>
        <li>
          <span className="swatch line" aria-hidden="true" />
          Cumplimiento del SLA (escala de la derecha)
        </li>
      </ul>
    </div>
  );
}

/** How to read the balance, and what it cannot measure (coverage), said instead of guessed. */
function MonthlyNotes({ self, historical, unattributed }: { self: boolean; historical: number; unattributed: number }) {
  const unmeasured = self
    ? historical === 1
      ? '1 ticket asignado a ti ya solucionado no tiene'
      : `${historical} tickets asignados a ti ya solucionados no tienen`
    : historical === 1
      ? '1 ticket ya solucionado no tiene'
      : `${historical} tickets ya solucionados no tienen`;
  return (
    <section className="panel agent-metrics-notes" aria-labelledby="monthly-notes-title">
      <Clock3 size={18} />
      <div>
        <h2 id="monthly-notes-title">Cómo leer el balance</h2>
        <p>
          Los meses son de Santiago y el mes en curso llega hasta hoy. El cumplimiento del SLA cuenta solo las
          resoluciones registradas, con el plazo que tenían al resolverse.
        </p>
        <p>
          Un día con actividad es un día con al menos una respuesta, una nota interna o un cambio de estado. No mide
          horas conectadas ni sesiones.
        </p>
        {historical > 0 && <p>{unmeasured} una medición histórica del SLA; no se recalifican.</p>}
        {unattributed > 0 && (
          <p className="agent-metrics-coverage-warning">
            {unattributed === 1
              ? '1 resolución no tiene autor registrado: cuenta en el mes, no en una persona.'
              : `${unattributed} resoluciones no tienen autor registrado: cuentan en el mes, no en una persona.`}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * F6 — Balance mensual. `team` (Métricas del equipo › Mensual, admin and owner): created and solved per month, the SLA
 * of the solved, and a table per person with the days they worked. `self` (Mi desempeño): the same for the person
 * only. What the server returns decides what is drawn (an agent always gets only their own row).
 */
export function MonthlyMetricsPanel({
  memberId,
  scope,
  tabs,
}: {
  memberId?: string;
  scope: 'team' | 'self';
  /** The tabs of Métricas del equipo, under the heading. */
  tabs?: ReactNode;
}) {
  const [months, setMonths] = useState(String(MONTHLY_DEFAULT_MONTHS));
  const [chosenMonth, setChosenMonth] = useState('');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; data: MonthlyMetricsReport | null; error: string } | null>(null);
  const params = new URLSearchParams({ months });
  if (scope === 'self' && memberId) params.set('memberId', memberId);
  const query = params.toString();
  const requestKey = `${memberId || ''}:${query}:${revision}`;
  const current = result?.key === requestKey ? result : null;
  const report = current?.data ?? null;
  const loading = current === null;
  // This panel's place in the lane, and whether the next request comes from the months selector.
  const [owner] = useState(() => ({}));
  const debounceNext = useRef(false);
  useEffect(() => {
    monthlyLane.want(owner, {
      key: requestKey,
      delayMs: debounceNext.current ? MONTHS_DEBOUNCE_MS : 0,
      run: signal => fetchMonthly(query, memberId, signal),
      deliver: outcome =>
        setResult(
          'data' in outcome
            ? { key: outcome.key, data: outcome.data, error: '' }
            : {
                key: outcome.key,
                data: null,
                error: outcome.error instanceof Error ? outcome.error.message : 'No se pudo cargar el balance mensual.',
              },
        ),
    });
    debounceNext.current = false;
    return () => monthlyLane.release(owner);
  }, [owner, query, requestKey, memberId]);

  const self = scope === 'self';
  const team = report?.scope === 'team';
  const balance = report?.balance ?? [];
  const selected: MonthlyBalance | undefined = balance.find(month => month.month === chosenMonth) ?? balance.at(-1);
  const ownRow = (month: MonthlyBalance) => month.agents[0];
  const first: MonthlyChartSeries = team
    ? { label: 'Creados', values: balance.map(month => month.created ?? 0) }
    : { label: 'Respuestas públicas', values: balance.map(month => ownRow(month)?.publicReplies ?? 0) };
  const second: MonthlyChartSeries = { label: 'Resueltos', values: balance.map(month => month.resolutions) };
  const sla = balance.map(month => month.slaCompliancePercent);
  const unattributed = balance.reduce((sum, month) => sum + (month.unattributedResolutions ?? 0), 0);
  const historical = report?.coverage.historicalResolvedWithoutMeasurement ?? 0;
  const rows = selected?.agents ?? [];
  // m-2: the tables' captions sit under their scrolling frame, so they wrap to the screen instead of being cut.
  const captions = useId();
  return (
    <div className="agent-metrics monthly-metrics">
      <div className="page-heading">
        <div>
          <h1>{self ? 'Mi desempeño' : 'Métricas del equipo'}</h1>
          <p>
            {self
              ? 'Tus respuestas, resoluciones, SLA y días con actividad, mes a mes.'
              : 'Balance de cada mes y desempeño por persona.'}
          </p>
        </div>
        <div className="heading-actions">
          <label className="monthly-range">
            Meses
            <select
              aria-label="Meses del balance"
              value={months}
              onChange={event => {
                debounceNext.current = true;
                setMonths(event.target.value);
              }}
            >
              <option value="3">Últimos 3 meses</option>
              <option value="6">Últimos 6 meses</option>
              <option value="12">Últimos 12 meses</option>
            </select>
          </label>
          <button
            className="secondary"
            type="button"
            aria-label="Actualizar balance mensual"
            disabled={loading}
            onClick={() => setRevision(value => value + 1)}
          >
            <RefreshCw size={16} />
            Actualizar
          </button>
        </div>
      </div>
      {tabs}
      <div className="monthly-metrics-body" aria-busy={loading}>
        {current?.error && (
          <div className="error-banner" role="alert">
            {current.error}
            <button type="button" className="secondary" onClick={() => setRevision(value => value + 1)}>
              Reintentar
            </button>
          </div>
        )}
        {loading && (
          <section className="panel">
            <SkeletonTable label="Calculando el balance mensual…" rows={4} columns={5} />
          </section>
        )}
        {report && balance.length > 0 && selected && (
          <>
            <section className="panel monthly-chart-panel" aria-labelledby="monthly-chart-title">
              <div className="section-head">
                <h2 id="monthly-chart-title">
                  {team ? 'Creados y resueltos por mes' : 'Tus respuestas y resoluciones por mes'}
                </h2>
                <span>
                  {monthLabel(balance[0].month)} a {monthLabel(balance.at(-1)!.month)}
                </span>
              </div>
              <MonthlyChart
                months={balance.map(month => month.month)}
                first={first}
                second={second}
                sla={sla}
                title={team ? 'Tickets creados y resueltos por mes' : 'Tus respuestas públicas y resoluciones por mes'}
              />
              {/* The chart's table: the same figures, for reading and for a screen reader. */}
              <div className="agent-metrics-table-wrap" tabIndex={0} role="region" aria-label="Balance por mes">
                <table className="monthly-table" aria-labelledby={`${captions}-months`}>
                  <thead>
                    <tr>
                      <th scope="col">Mes</th>
                      <th scope="col">{first.label}</th>
                      <th scope="col">Resueltos</th>
                      <th scope="col">A tiempo</th>
                      <th scope="col">Fuera de plazo</th>
                      <th scope="col">Cumplimiento del SLA</th>
                      {/* F2: the administration only (a team figure; one person's report has none). */}
                      {team && <th scope="col">Prioridad bajada</th>}
                      {!team && <th scope="col">Días con actividad</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {balance.map((month, index) => (
                      <tr key={month.month}>
                        <th scope="row">{monthLabel(month.month)}</th>
                        <td>{first.values[index]}</td>
                        <td>{month.resolutions}</td>
                        <td>{month.slaMet}</td>
                        <td>{month.slaBreached}</td>
                        <td>{percentage(month.slaCompliancePercent)}</td>
                        {team && <td>{month.loweredPriority ?? 0}</td>}
                        {!team && <td>{ownRow(month)?.activeDays ?? 0}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="monthly-table-caption" id={`${captions}-months`}>
                Balance por mes. El mes en curso llega hasta hoy (hora de Santiago).
                {team && ' «Prioridad bajada»: resueltos con una prioridad menor que la que tenían al crearse.'}
              </p>
            </section>
            <section className="panel" aria-labelledby="monthly-people-title">
              <div className="section-head monthly-people-head">
                <h2 id="monthly-people-title">{team ? 'Por persona' : 'Tu detalle del mes'}</h2>
                <label className="monthly-range">
                  Mes
                  <select
                    aria-label="Mes del detalle"
                    value={selected.month}
                    onChange={event => setChosenMonth(event.target.value)}
                  >
                    {balance.map(month => (
                      <option key={month.month} value={month.month}>
                        {monthLabel(month.month)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {rows.length === 0 ? (
                <EmptyState icon={<Users size={22} />} title="Sin actividad registrada en este mes" />
              ) : (
                <>
                  <div
                    className="agent-metrics-table-wrap"
                    tabIndex={0}
                    role="region"
                    aria-label={team ? 'Desempeño por persona' : 'Tu desempeño del mes'}
                  >
                    <table className="monthly-table" aria-labelledby={`${captions}-people`}>
                      <thead>
                        <tr>
                          <th scope="col">Persona</th>
                          <th scope="col">Días con actividad</th>
                          <th scope="col">Respuestas públicas</th>
                          <th scope="col">Primera respuesta</th>
                          <th scope="col">Resoluciones</th>
                          <th scope="col">SLA cumplido</th>
                          <th scope="col">SLA incumplido</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(row => (
                          <tr key={row.memberId}>
                            <th scope="row">
                              <strong>{row.name}</strong>
                            </th>
                            <td>{row.activeDays}</td>
                            <td>{row.publicReplies}</td>
                            <td>
                              {hours(row.averageFirstResponseHours)}
                              <small>
                                {row.firstResponseCount} {row.firstResponseCount === 1 ? 'medición' : 'mediciones'}
                              </small>
                            </td>
                            <td>{row.resolutions}</td>
                            <td>
                              {row.slaMet}
                              <small>{percentage(row.slaCompliancePercent)}</small>
                            </td>
                            <td>{row.slaBreached}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="monthly-table-caption" id={`${captions}-people`}>
                    {team
                      ? 'Ordenado por nombre: no es un ranking. Cada fila es lo que hizo esa persona en el mes.'
                      : 'Lo que hiciste en el mes elegido.'}
                  </p>
                </>
              )}
            </section>
            <MonthlyNotes self={self} historical={historical} unattributed={team ? unattributed : 0} />
          </>
        )}
        {report && balance.length === 0 && (
          <EmptyState icon={<CalendarDays size={22} />} title="Sin meses para mostrar" />
        )}
      </div>
    </div>
  );
}
