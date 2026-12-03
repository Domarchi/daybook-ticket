'use client';
import { type CSSProperties } from 'react';
import { type Ticket } from '../../lib/types';
import { isActive, isFinished } from '../../lib/ticket-status';
import { TicketStub } from '../talon';
import { AssigneeBadge, DeskLink, Priority, Status, since, sla } from './shared';

/**
 * The inbox on narrow screens: one card per ticket instead of a table that scrolls sideways.
 * Same data and actions as the table: the card opens the ticket, the checkbox feeds bulk actions.
 */
export function TicketCards({
  tickets,
  selected,
  setSelected,
  now,
  onOpen,
  arrived,
  rowIn,
}: {
  tickets: Ticket[];
  selected: number[];
  setSelected: (ids: number[]) => void;
  now: number;
  onOpen: (ticket: Ticket) => void;
  /** Tickets que acaban de llegar por el feed en vivo: salen impresos (app/adentro.css). */
  arrived?: ReadonlySet<number>;
  /** La cascada de la primera carga (`.db-row-in` de @daybook/design), por ticket. */
  rowIn?: (id: number) => { className: string; style: CSSProperties } | null;
}) {
  const allSelected = tickets.length > 0 && tickets.every(ticket => selected.includes(ticket.id));
  return (
    <div className="ticket-cards-wrap">
      <label className="ticket-cards-select-all">
        <input
          type="checkbox"
          checked={allSelected}
          onChange={event => setSelected(event.target.checked ? tickets.map(ticket => ticket.id) : [])}
        />
        Seleccionar tickets de esta vista
      </label>
      <ul className="ticket-cards" aria-label="Tickets">
        {tickets.map(ticket => {
          const checked = selected.includes(ticket.id);
          const late = isActive(ticket.status) && sla(ticket, now) === 'Vencido';
          const printed = arrived?.has(ticket.id);
          const enter = printed ? null : rowIn?.(ticket.id);
          return (
            <li
              key={ticket.id}
              className={`ticket-card${checked ? ' is-selected' : ''}${printed ? ' is-printed' : ''}${enter ? ` ${enter.className}` : ''}`}
              style={enter?.style}
            >
              <label className="ticket-card-check">
                <input
                  type="checkbox"
                  aria-label={`Seleccionar ticket ${ticket.id}`}
                  checked={checked}
                  onChange={event =>
                    setSelected(
                      event.target.checked ? [...selected, ticket.id] : selected.filter(id => id !== ticket.id),
                    )
                  }
                />
              </label>
              <DeskLink className="ticket-card-main" to={{ ticketId: ticket.id }} onNavigate={() => onOpen(ticket)}>
                {/* El talón con el número; el rombo perforado, solo si ya está solucionado. */}
                <TicketStub id={ticket.id} punched={isFinished(ticket.status)} />
                <span className="ticket-card-top">
                  <Status ticket={ticket} />
                  <Priority priority={ticket.priority} />
                </span>
                <span className="ticket-card-subject">{ticket.subject}</span>
                <span className="ticket-card-meta">
                  {ticket.requesterName} · {ticket.department}
                </span>
                <span className="ticket-card-foot">
                  <span className="assignee">
                    <AssigneeBadge name={ticket.assignee} />
                  </span>
                  <span className="ticket-card-time">
                    {since(ticket.updatedAt, now) === 'Ahora'
                      ? 'Actualizado ahora'
                      : `Actualizado hace ${since(ticket.updatedAt, now)}`}
                    {isActive(ticket.status) && (
                      <>
                        {' '}
                        · <span className={late ? 'late-text' : ''}>{sla(ticket, now)}</span>
                      </>
                    )}
                  </span>
                </span>
              </DeskLink>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
