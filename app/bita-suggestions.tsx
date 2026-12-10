'use client';
/**
 * Bita inside a ticket: one «Bita ▾» menu in the chat header with «Resumir ticket», «Sugerir solución» and «Pasos a
 * seguir»; what the first two find shows in a box above the conversation, only once there is something to show.
 *
 * "Sugerir solución" (feature 2). The first button costs nothing: it shows the classifier's category,
 * the most similar solved tickets with the team's reply, and related knowledge articles, all from fixed rules. The
 * second button hands the ticket to Bita's chat, which writes diagnosis and solution steps citing those sources and
 * spends one message of the daily quota.
 *
 * "Resumir ticket" (feature 4) recaps a long ticket for whoever picks it up halfway: a short ticket gets a notice and
 * costs nothing; a long one spends one message. The recap stays in this box, for the team; it is never sent.
 *
 * Shown only when Bita is available for this person; it never writes to the ticket.
 */
import { readDaybookJson } from '@/lib/browser-json';
import { daybookFetch } from '@/lib/browser-request';
import {
  askForSolution,
  isRecapResponse,
  isSuggestionsResponse,
  recapLines,
  type SuggestionsView,
} from '@/lib/assistant-ui';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { BitaAvatar } from './bita-avatar';
import './bita.css';
import { ticketNumber } from '@/lib/ticket-number';

type MenuItem = { label: string; busy?: boolean; disabled?: boolean; onSelect: () => void };
const menuEntries = (root: HTMLElement | null) => [
  ...(root?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
];

/**
 * A small menu button, keyboard and screen-reader friendly (WAI-ARIA menu button): Enter, Space or ↓ open it on the
 * first item, ↑ on the last; arrows, Home and End move; Escape closes it back on the button; Tab or a click outside
 * close it.
 */
function BitaMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusOn = useRef<'first' | 'last' | null>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const list = menuEntries(menu.current);
    const target = focusOn.current === 'last' ? list[list.length - 1] : list[0];
    target?.focus();
    const outside = (event: PointerEvent) => {
      const node = event.target as Node;
      if (!menu.current?.contains(node) && !button.current?.contains(node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const show = (where: 'first' | 'last') => {
    focusOn.current = where;
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      show(event.key === 'ArrowUp' ? 'last' : 'first');
    }
  };
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = menuEntries(menu.current);
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => {
      event.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(list.length - 1);
    else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') setOpen(false);
  };
  return (
    <div className="bita-menu">
      <button
        ref={button}
        type="button"
        className="bita-menu-button"
        aria-label="Opciones de Bita"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : show('first'))}
        onKeyDown={onButtonKey}
      >
        <BitaAvatar size={22} />
        Bita
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div ref={menu} id={menuId} className="bita-menu-list" role="menu" aria-label="Bita" onKeyDown={onMenuKey}>
          {items.map(item => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled || undefined}
              aria-busy={item.busy || undefined}
              onClick={() => {
                if (item.disabled) return;
                close(true);
                item.onSelect();
              }}
            >
              {item.busy && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Bita's help inside a ticket: the menu for the chat header and the box with what it found (null until then). */
export function useBitaTicketHelp({
  ticketId,
  onAsk,
  onOpenTicket,
}: {
  ticketId: number;
  /** Present only when Bita is available for this person; without it there is no menu and no box. */
  onAsk?: (text: string) => void;
  onOpenTicket: (id: number) => void;
}): { menu: ReactNode; results: ReactNode } {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [data, setData] = useState<SuggestionsView | null>(null);
  const [error, setError] = useState('');
  const [recapState, setRecapState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [recap, setRecap] = useState<{ text: string | null; note: string }>({ text: null, note: '' });

  const summarize = async () => {
    setRecapState('loading');
    try {
      const response = await daybookFetch(`/api/assistant/tickets/${ticketId}/recap`, { method: 'POST' });
      const result = await readDaybookJson(response, { validate: isRecapResponse });
      const left =
        result.remaining === null
          ? ''
          : ` Te quedan ${result.remaining} ${result.remaining === 1 ? 'mensaje' : 'mensajes'} de Bita hoy.`;
      setRecap(
        result.recap === null
          ? { text: null, note: `${result.notice}${left}` }
          : {
              text: result.recap,
              note: `${result.cut ? 'El resumen quedó cortado. ' : ''}Resumen hecho con IA: revisa la conversación antes de actuar.${left}`,
            },
      );
      setRecapState('ready');
    } catch (failure) {
      setRecap({
        text: null,
        note: failure instanceof Error ? failure.message : 'Bita no pudo resumir el ticket. Intenta de nuevo.',
      });
      setRecapState('failed');
    }
  };

  const load = async () => {
    setState('loading');
    setError('');
    try {
      const response = await daybookFetch(`/api/assistant/tickets/${ticketId}/suggestions`);
      const result = await readDaybookJson(response, { validate: isSuggestionsResponse });
      setData(result.suggestions);
      setState('ready');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudieron leer las sugerencias.');
      setState('failed');
    }
  };

  if (!onAsk) return { menu: null, results: null };
  const menu = (
    <BitaMenu
      items={[
        {
          label: recapState === 'loading' ? 'Resumiendo…' : 'Resumir ticket',
          busy: recapState === 'loading',
          disabled: recapState === 'loading',
          onSelect: () => void summarize(),
        },
        {
          label: state === 'loading' ? 'Buscando…' : state === 'ready' ? 'Volver a buscar' : 'Sugerir solución',
          busy: state === 'loading',
          disabled: state === 'loading',
          onSelect: () => void load(),
        },
        { label: 'Pasos a seguir', onSelect: () => onAsk(askForSolution(ticketId)) },
      ]}
    />
  );
  if (recapState === 'idle' && state === 'idle') return { menu, results: null };
  const results = (
    <section className="bita-suggestions" aria-label="Sugerencias de Bita">
      <div className="bita-suggestions-head">
        <div>
          <BitaAvatar size={26} />
          <strong>Bita en este ticket</strong>
        </div>
      </div>
      {(recapState === 'loading' || state === 'loading') && (
        <p className="bita-suggestions-note" role="status">
          {recapState === 'loading' ? 'Resumiendo el ticket…' : 'Buscando tickets y artículos parecidos…'}
        </p>
      )}
      {recapState === 'failed' && (
        <p className="bita-suggestions-note" role="alert">
          {recap.note}
        </p>
      )}
      {recapState === 'ready' && (
        <div className="bita-recap" role="status" aria-label="Resumen de Bita">
          {recap.text && (
            <>
              <h3>Resumen para quien toma el ticket</h3>
              <ul>
                {recapLines(recap.text).map((line, index) => (
                  <li key={index} className={line.label ? 'labeled' : undefined}>
                    {line.label && <strong>{line.label} </strong>}
                    {line.text}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="bita-suggestions-note">{recap.note}</p>
        </div>
      )}
      {state === 'failed' && (
        <p className="bita-suggestions-note" role="alert">
          {error}
        </p>
      )}
      {state === 'ready' && data && (
        <div className="bita-suggestions-body" role="status">
          <h3>¿Cómo se resolvió algo parecido?</h3>
          <p>
            Categoría propuesta: <strong>{data.categoria.etiqueta}</strong> (confianza {data.categoria.confianza}
            {data.categoria.palabras.length ? `; por «${data.categoria.palabras.join(', ')}»` : ''}).
          </p>
          <h3>Tickets solucionados parecidos</h3>
          {data.similares.length ? (
            <ul>
              {data.similares.map(item => (
                <li key={item.numero}>
                  <button
                    type="button"
                    className="bita-link"
                    aria-label={`Abrir el ticket ${ticketNumber(item.numero)}`}
                    onClick={() => onOpenTicket(item.numero)}
                  >
                    {ticketNumber(item.numero)}
                  </button>{' '}
                  {item.asunto}
                  {item.misma_categoria && <span className="bita-tag">misma categoría</span>}
                  {item.respuesta_del_equipo && <p>Respuesta del equipo: {item.respuesta_del_equipo}</p>}
                  {!item.respuesta_del_equipo && item.nota_interna && <p>Nota interna: {item.nota_interna}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="bita-suggestions-note">No encontré tickets solucionados con palabras en común.</p>
          )}
          <h3>Base de conocimiento</h3>
          {data.articulos.length ? (
            <ul>
              {data.articulos.map(item => (
                <li key={item.articulo}>
                  Artículo A{item.articulo}: {item.titulo}
                  {item.estado !== 'aprobado' && <span className="bita-tag">{item.estado}</span>}
                  {item.extracto && <p>{item.extracto}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="bita-suggestions-note">No hay artículos relacionados.</p>
          )}
          <p className="bita-suggestions-note">
            Buscado por: {data.palabras_buscadas.join(', ') || 'sin palabras útiles en el asunto'}. Esto no usa IA ni
            gasta mensajes; «Pasos a seguir» sí gasta uno.
          </p>
        </div>
      )}
    </section>
  );
  return { menu, results };
}
