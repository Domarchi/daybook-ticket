'use client';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { solvedCount } from '../../lib/ticket-status';
import { type Ticket, type Workspace } from '../../lib/types';
import { since, Avatar, Status, Empty } from './shared';

export function Overview({ data, now, onOpen }: { data: Workspace; now: number; onOpen: (t: Ticket) => void }) {
  const total = data.ticketCounts?.all ?? data.tickets.length;
  const resolved = data.ticketCounts ? solvedCount(data.ticketCounts) : 0;
  return (
    <div className="overview-grid">
      <section className="panel">
        <div className="section-head">
          <h2>Distribución por departamento</h2>
          <span>Todos los tickets</span>
        </div>
        <div className="bar-chart">
          {[
            ...new Set([...data.settings.departments, ...(data.ticketDepartments ?? []).map(item => item.department)]),
          ].map((d, i) => {
            const n = data.ticketDepartments?.find(item => item.department === d)?.total ?? 0;
            return (
              <div className="bar-row" key={d}>
                <div>
                  <span>{d}</span>
                  <strong>{n}</strong>
                </div>
                <div className="bar-track">
                  {/* Todo el ancho, escalado a su parte: se llena al abrir con transform (app/adentro.css). */}
                  <span
                    style={{
                      transform: `scaleX(${total ? n / total : 0})`,
                      background: ['#6375d6', '#94afa6', '#c8d58b'][i % 3],
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <section className="panel">
        <div className="section-head">
          <h2>Balance de atención</h2>
          <CheckCircle2 size={18} />
        </div>
        <div className="resolution">
          <div className="donut">
            {/* El anillo es un trazo que se dibuja al abrir (app/adentro.css): largo 100, la parte solucionada. */}
            <svg viewBox="0 0 140 140" aria-hidden="true" focusable="false">
              <circle className="donut-track" cx="70" cy="70" r="63.25" pathLength={100} />
              <circle
                className="donut-fill"
                cx="70"
                cy="70"
                r="63.25"
                pathLength={100}
                stroke="#8daba1"
                style={{ strokeDashoffset: 100 - (total ? (resolved / total) * 100 : 0) }}
              />
            </svg>
            <div>
              <strong>{total ? Math.round((resolved / total) * 100) : 0}%</strong>
              <span>solucionados</span>
            </div>
          </div>
          <p>
            {resolved} de {total} tickets.
          </p>
        </div>
      </section>
      <section className="panel recent">
        <div className="section-head">
          <h2>Últimos tickets</h2>
        </div>
        {data.tickets.length === 0 ? (
          <Empty title="Sin tickets" />
        ) : (
          data.tickets.slice(0, 5).map(t => (
            <button className="recent-row" key={t.id} onClick={() => onOpen(t)}>
              <Avatar name={t.requesterName} small />
              <div>
                <strong>{t.subject}</strong>
                <small>
                  {t.requesterName} · {since(t.updatedAt, now)}
                </small>
              </div>
              <Status ticket={t} />
              <ChevronRight size={17} />
            </button>
          ))
        )}
      </section>
    </div>
  );
}
