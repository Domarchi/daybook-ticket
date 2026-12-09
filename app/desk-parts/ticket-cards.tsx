'use client';
import { type AnimationEvent, type CSSProperties } from 'react';
import { type Ticket } from '../../lib/types';
import { isActive, isFinished } from '../../lib/ticket-status';
import { TicketStub } from '../talon';
import type { RowExit } from '@/hooks/use-row-exit';
import { AssigneeBadge, DeskLink, Priority, SlaChip, Status, since } from './shared';
import { ticketNumber } from '../../lib/ticket-number';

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
  exitOf,
  onExitAnimationEnd,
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
  /** Cards leaving the queue (hooks/use-row-exit): they fade and slide, then their place closes. */
  exitOf?: (id: number) => RowExit | undefined;
  onExitAnimationEnd?: (id: number, event: AnimationEvent<HTMLElement>) => void;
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
          const exit = exitOf?.(ticket.id);
          if (exit?.phase === 'gone') return null;
          if (exit?.phase === 'collapse')
            return (
              <li
                key={ticket.id}
                className="card-exit-spacer"
                aria-hidden="true"
                onAnimationEnd={event => onExitAnimationEnd?.(ticket.id, event)}
                style={{ '--row-h': `${exit.height}px` } as CSSProperties}
              />
            );
          const printed = !exit && arrived?.has(ticket.id);
          const enter = printed || exit ? null : rowIn?.(ticket.id);
          return (
            <li
              key={ticket.id}
              data-row-id={ticket.id}
              className={`ticket-card${checked ? ' is-selected' : ''}${printed ? ' is-printed' : ''}${enter ? ` ${enter.className}` : ''}${exit ? ' is-leaving' : ''}`}
              style={enter?.style}
              inert={exit ? true : undefined}
              onAnimationEnd={exit ? event => onExitAnimationEnd?.(ticket.id, event) : undefined}
            >
              <label className="ticket-card-check">
                <input
                  type="checkbox"
                  aria-label={`Seleccionar ticket ${ticketNumber(ticket.id)}`}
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
                        <SlaChip ticket={ticket} now={now} />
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
