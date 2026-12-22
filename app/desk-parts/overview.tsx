'use client';
import { departmentBars } from '@/lib/department-bars';
import { ArrowRight, CheckCircle2, Flame } from 'lucide-react';
import { solvedCount } from '../../lib/ticket-status';
import { countOf } from '../../lib/plural';
import { ticketNumber } from '../../lib/ticket-number';
import type { OverviewScope } from '../../lib/overview-cards';
import { type Ticket, type Workspace } from '../../lib/types';
import { DeskLink, Priority, SlaChip } from './shared';

/**
 * The Resumen under the cards. «Prioridad alta» follows the scope (Mis tickets / Todo el espacio); the department
 * bars and the balance are of the whole workspace and say so. «Últimos tickets» left: it repeated the inbox.
 */
export function Overview({
  data,
  now,
  scope,
  elevatedTotal,
  onOpen,
  onShowAll,
}: {
  data: Workspace;
  now: number;
  scope: OverviewScope;
  /** The «Prioridad alta» counter of getTicketCounts (elevated or mineElevated): the total of the linked list. */
  elevatedTotal: number;
  onOpen: (t: Ticket) => void;
  onShowAll: () => void;
}) {
  const total = data.ticketCounts?.all ?? data.tickets.length;
  // The ring counts every finished ticket: solved plus closed. The caption splits them, so it matches the
  // «Solucionados» card above (solved only) instead of contradicting it.
  const resolved = data.ticketCounts ? solvedCount(data.ticketCounts) : 0;
  const solvedOnly = data.ticketCounts?.resolved ?? 0,
    closedOnly = data.ticketCounts?.closed ?? 0;
  const elevated = (scope === 'mine' ? data.elevatedTickets?.mine : data.elevatedTickets?.all) ?? [];
  const emptyText =
    scope === 'mine' ? 'No tienes tickets de prioridad alta abiertos.' : 'No hay tickets de prioridad alta abiertos.';
  return (
    <div className="overview-grid">
      <section className="panel priority-panel" aria-labelledby="prioridad-alta">
        <div className="section-head">
          <h2 id="prioridad-alta">Prioridad alta</h2>
          <span>{scope === 'mine' ? 'Mis tickets' : 'Todo el espacio'} · alta o urgente, por plazo</span>
        </div>
        {elevated.length === 0 ? (
          <p className="panel-help priority-empty">
            <Flame size={16} aria-hidden="true" />
            {emptyText}
          </p>
        ) : (
          <ul className="priority-list">
            {elevated.map(ticket => (
              <li key={ticket.id}>
                <DeskLink to={{ ticketId: ticket.id }} onNavigate={() => onOpen(ticket)} className="priority-row">
                  <span className="priority-row-main">
                    <strong>
                      <span className="ticket-number">{ticketNumber(ticket.id)}</span>
                      {ticket.subject}
                    </strong>
                    <small>
                      {ticket.requesterName} · {ticket.department}
                    </small>
                  </span>
                  <span className="priority-row-meta">
                    <Priority priority={ticket.priority} />
                    <SlaChip ticket={ticket} now={now} />
                  </span>
                </DeskLink>
              </li>
            ))}
          </ul>
        )}
        {elevatedTotal > 0 && (
          <div className="overview-more">
            <button type="button" className="text-button" onClick={onShowAll}>
              Ver {countOf(elevatedTotal, 'ticket', 'tickets')} en la bandeja
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <div className="section-head">
          <h2>
            <CheckCircle2 size={18} aria-hidden="true" />
            Balance de atención
          </h2>
          <span>Todo el espacio</span>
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
                style={{ strokeDashoffset: 100 - (total ? (resolved / total) * 100 : 0) }}
              />
            </svg>
            <div>
              <strong>{total ? Math.round((resolved / total) * 100) : 0}%</strong>
              <span>terminados</span>
            </div>
          </div>
          <p>
            {resolved} de {countOf(total, 'ticket', 'tickets')} terminados:{' '}
            {countOf(solvedOnly, 'solucionado', 'solucionados')} y {countOf(closedOnly, 'cerrado', 'cerrados')}.
          </p>
        </div>
      </section>
      <section className="panel overview-departments">
        <div className="section-head">
          <h2>Distribución por departamento</h2>
          <span>Todo el espacio</span>
        </div>
        <div className="bar-chart">
          {departmentBars(data.ticketDepartments).map(({ department: d, total: n }) => (
            <div className="bar-row" key={d}>
              <div>
                <span>{d}</span>
                <strong>{n}</strong>
              </div>
              <div className="bar-track">
                {/* Todo el ancho, escalado a su parte: se llena al abrir con transform (app/adentro.css). */}
                {/* Una sola medida, un solo color: el dorado de la marca (claro y oscuro, app/adentro.css). */}
                <span style={{ transform: `scaleX(${total ? n / total : 0})` }} />
              </div>
            </div>
          ))}
          {!departmentBars(data.ticketDepartments).length && <p className="panel-help">Aún no hay tickets.</p>}
        </div>
      </section>
    </div>
  );
}
