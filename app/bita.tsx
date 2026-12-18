'use client';
/**
 * Bita's chat: a button in the top bar that opens a panel to ask about the desk and about how to solve a ticket.
 * Read-only (see `app/api/assistant/route.ts`).
 *
 * Loaded with `next/dynamic` from the desk, and only when the server says Bita is available for this person
 * (`app/page.tsx`): whoever does not have it downloads none of this. The conversation lives only in this tab's memory:
 * the server keeps none, and a reload starts over.
 *
 * What it shows without spending messages: the desk summary when the panel opens (`/api/assistant/summary`, fixed
 * rules) and ticket numbers in answers turned into links.
 */
import { BrowserJsonError, readDaybookJson } from '@/lib/browser-json';
import { daybookFetch } from '@/lib/browser-request';
import {
  ASSISTANT_NAME,
  firstName,
  hourInChile,
  introduction,
  isChatResponse,
  isUrgentLine,
  remainingNotice,
  isSummaryResponse,
  splitWithLinks,
  suggestedQuestions,
  summaryLines,
  type AssistantScreen,
  type DeskSummaryView,
  type ChatOffer,
} from '@/lib/assistant-ui';
import { PanelRight, Send, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { BitaAvatar } from './bita-avatar';
import { BitaActionCard } from './bita-action';
import { BitaReportDownload } from './bita-report';
import { ticketNumber } from '@/lib/ticket-number';
import './bita.css';

type ChatEntry = { id: number; role: 'user' | 'assistant'; content: string; actions?: ChatOffer[] };
export type BitaRequest = { id: number; text: string } | null;

/** Messages sent per request. The server trims to 8 on its own; this only avoids sending more over the network. */
const MESSAGES_SENT = 12;
const MAX_LENGTH = 2000;
const DOCK_MIN_WIDTH = 1100;
const DOCK_KEY = 'bita-acoplado';
const DOCK_QUERY = `(min-width: ${DOCK_MIN_WIDTH}px)`;

function subscribeToWidth(onChange: () => void) {
  const query = window.matchMedia(DOCK_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
const isWideScreen = () => window.matchMedia(DOCK_QUERY).matches;
const isWideOnServer = () => false;

/** Without storage (private window, blocked data) the panel simply floats. */
function readDocked() {
  try {
    return window.localStorage.getItem(DOCK_KEY) === '1';
  } catch {
    return false;
  }
}

/** The summary is fetched again if the panel opens after this long. */
const SUMMARY_FRESH_MS = 2 * 60 * 1000;

function TextWithLinks({
  text,
  onOpenTicket,
  onOpenKnowledge,
}: {
  text: string;
  onOpenTicket: (id: number) => void;
  onOpenKnowledge: () => void;
}) {
  return (
    <>
      {splitWithLinks(text).map((piece, index) =>
        piece.kind === 'text' ? (
          <span key={index}>{piece.text}</span>
        ) : piece.kind === 'ticket' ? (
          <button
            key={index}
            type="button"
            className="bita-link"
            // El nombre accesible contiene lo que se lee («#23», «ticket 23»), como pide WCAG 2.5.3.
            aria-label={piece.text.startsWith('#') ? `Abrir el ticket ${piece.text}` : `Abrir ${piece.text}`}
            onClick={() => onOpenTicket(piece.id)}
          >
            {piece.text}
          </button>
        ) : (
          <button
            key={index}
            type="button"
            className="bita-link"
            aria-label={`Abrir la base de conocimiento (artículo ${piece.id})`}
            onClick={onOpenKnowledge}
          >
            {piece.text}
          </button>
        ),
      )}
    </>
  );
}

async function post(messages: ChatEntry[]) {
  const response = await daybookFetch(
    '/api/assistant',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: messages
          .slice(-MESSAGES_SENT)
          .map(({ role, content }) => ({ role, content: content.slice(0, MAX_LENGTH) })),
      }),
    },
    `${ASSISTANT_NAME} no pudo responder: se cortó la conexión. Intenta de nuevo.`,
  );
  return readDaybookJson(response, { validate: isChatResponse });
}

export default function Bita({
  name,
  screen,
  open,
  onOpenChange,
  topbarButton,
  request,
  onOpenTicket,
  onOpenKnowledge,
  onTicketChanged,
}: {
  name: string;
  screen: AssistantScreen;
  /** Open or closed is the desk's: the topbar button and Ctrl+J live there. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The topbar button (from 1024 px): closing the panel gives focus back to it when the round button is hidden. */
  topbarButton?: RefObject<HTMLButtonElement | null>;
  /** After a confirmed change (feature 6) the desk reloads, so the ticket and the inbox show it. */
  onTicketChanged?: () => void;
  /** A question asked from elsewhere (the ticket's "Pedir a Bita"): opening the panel sends it. */
  request: BitaRequest;
  onOpenTicket: (id: number) => void;
  onOpenKnowledge: () => void;
}) {
  const setOpen = onOpenChange;
  // Below 1024 px the round button gets smaller while the page scrolls down and comes back when it scrolls up.
  const [shrunk, setShrunk] = useState(false);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [docked, setDocked] = useState(readDocked);
  // On desktop the panel can dock to the side: the page shifts over instead of staying covered. The choice is
  // remembered in this browser.
  const wideScreen = useSyncExternalStore(subscribeToWidth, isWideScreen, isWideOnServer);
  const isDocked = open && docked && wideScreen;
  useEffect(() => {
    if (!isDocked) return;
    document.documentElement.dataset.bitaDocked = '1';
    return () => {
      delete document.documentElement.dataset.bitaDocked;
    };
  }, [isDocked]);
  const toggleDock = () => {
    setDocked(current => {
      try {
        window.localStorage.setItem(DOCK_KEY, current ? '0' : '1');
      } catch {
        /* no storage */
      }
      return !current;
    });
  };
  const [summary, setSummary] = useState<DeskSummaryView | null>(null);
  const [summaryState, setSummaryState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const nextId = useRef(1);
  const summaryAt = useRef(0);
  const handledRequest = useRef<number | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const panelId = useId();
  const [versions, setVersions] = useState<Record<number, number>>({});

  // The hour is fixed when the panel opens: the greeting does not change while it is being read.
  const greeting = useMemo(() => (open ? introduction(firstName(name), hourInChile()) : ''), [open, name]);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      field.current?.focus();
    } else if (wasOpen.current) {
      // Whichever button is on screen: the round one below 1024 px, the topbar one above.
      const round = launcher.current;
      if (round && round.offsetParent !== null) round.focus();
      else topbarButton?.current?.focus();
    }
  }, [open, topbarButton]);

  useEffect(() => {
    if (open) return;
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      // A few pixels of slack, so the bounce at the ends of the page does not toggle it.
      if (Math.abs(y - last) < 6) return;
      setShrunk(y > last && y > 24);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [open]);

  // The summary is a useful extra: if it cannot be read, the greeting shows without it and a short note says so.
  useEffect(() => {
    if (!open || Date.now() - summaryAt.current < SUMMARY_FRESH_MS) return;
    summaryAt.current = Date.now();
    const controller = new AbortController();
    setSummaryState('loading');
    daybookFetch('/api/assistant/summary', { signal: controller.signal })
      .then(response => readDaybookJson(response, { validate: isSummaryResponse }))
      .then(data => {
        setSummary(data.summary);
        if (data.remaining !== null) setRemaining(data.remaining);
        setSummaryState('idle');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        summaryAt.current = 0;
        setSummaryState('failed');
      });
    return () => controller.abort();
  }, [open]);

  // The field grows with what is typed, up to a cap; empty, it goes back to one line.
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 120)}px`;
  }, [text, open]);

  useEffect(() => {
    const zone = log.current;
    if (zone) zone.scrollTop = zone.scrollHeight;
  }, [entries, sending, error]);

  const send = useCallback(
    async (content: string) => {
      const clean = content.trim();
      if (!clean || sending) return;
      const mine: ChatEntry = { id: nextId.current++, role: 'user', content: clean };
      const conversation = [...entries, mine];
      setEntries(conversation);
      setText('');
      setError(null);
      setSending(true);
      try {
        const answer = await post(conversation);
        setEntries(current => [
          ...current,
          { id: nextId.current++, role: 'assistant', content: answer.reply, actions: answer.actions },
        ]);
        setRemaining(answer.remaining);
      } catch (failure) {
        // The unanswered message leaves the conversation and goes back to the field, to resend it with one tap.
        setEntries(current => current.filter(entry => entry.id !== mine.id));
        setText(clean);
        setError(
          failure instanceof BrowserJsonError || failure instanceof Error
            ? failure.message
            : `${ASSISTANT_NAME} no pudo responder. Intenta de nuevo.`,
        );
      } finally {
        setSending(false);
        if (window.matchMedia('(pointer: fine)').matches) field.current?.focus();
      }
    },
    [entries, sending],
  );

  // A question from the ticket page: open and send it once, even if React runs the effect twice.
  useEffect(() => {
    if (!request || handledRequest.current === request.id) return;
    handledRequest.current = request.id;
    setOpen(true);
    void send(request.text);
  }, [request, send, setOpen]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(text);
  };
  // Enter sends; Shift+Enter is a new line. Escape closes the panel.
  const onFieldKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(text);
    }
  };
  const onPanelKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
    }
  };
  const openTicket = (id: number) => {
    // On a phone the panel covers the page: close it so the ticket is visible.
    if (window.matchMedia('(max-width: 750px)').matches) setOpen(false);
    onOpenTicket(id);
  };

  return (
    <>
      {!open && (
        <button
          ref={launcher}
          type="button"
          className="bita-launcher"
          data-shrunk={shrunk ? 'true' : undefined}
          aria-expanded={false}
          aria-label={`Abrir el chat con ${ASSISTANT_NAME}`}
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          <BitaAvatar size={40} thinking={sending} />
        </button>
      )}
      {open && (
        <section
          id={panelId}
          className={isDocked ? 'bita-panel is-docked' : 'bita-panel'}
          role="dialog"
          aria-label={`${ASSISTANT_NAME}, asistente de Daybook Ticket`}
          onKeyDown={onPanelKey}
        >
          <header className="bita-header">
            <div className="bita-identity">
              <BitaAvatar size={40} thinking={sending} />
              <div>
                <h2>{ASSISTANT_NAME}</h2>
                <small>Asistente de la mesa de ayuda</small>
              </div>
            </div>
            <div className="bita-header-actions">
              {wideScreen && (
                <button
                  type="button"
                  className="bita-close"
                  onClick={toggleDock}
                  aria-pressed={docked}
                  aria-label={
                    docked ? `Soltar el chat con ${ASSISTANT_NAME}` : `Acoplar el chat con ${ASSISTANT_NAME} al costado`
                  }
                  title={docked ? 'Soltar el panel' : 'Acoplar al costado'}
                >
                  <PanelRight size={18} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="bita-close"
                onClick={() => setOpen(false)}
                aria-label={`Cerrar el chat con ${ASSISTANT_NAME}`}
              >
                <X size={18} />
              </button>
            </div>
          </header>

          <div
            ref={log}
            className="bita-log"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label="Conversación"
          >
            {entries.length === 0 && (
              <div className="bita-welcome">
                <div className="bita-row">
                  <BitaAvatar size={28} />
                  <p className="bita-message hers">{greeting}</p>
                </div>
                <section className="bita-block">
                  <h3 className="bita-label">Ahora</h3>
                  {summary ? (
                    <ul className="bita-summary" aria-label="Cómo va la bandeja">
                      {summaryLines(summary).map(line => (
                        <li key={line.text} className={isUrgentLine(line.text) ? 'urgent' : undefined}>
                          <span className="bita-summary-text">{line.text}</span>
                          {line.tickets.length > 0 && (
                            <span className="bita-summary-tickets">
                              {line.tickets.map(id => (
                                <button
                                  key={id}
                                  type="button"
                                  className="bita-link"
                                  aria-label={`Abrir el ticket ${ticketNumber(id)}`}
                                  onClick={() => openTicket(id)}
                                >
                                  {ticketNumber(id)}
                                </button>
                              ))}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : summaryState === 'loading' ? (
                    <p className="bita-summary-loading" role="status">
                      Revisando la bandeja…
                    </p>
                  ) : summaryState === 'failed' ? (
                    <p className="bita-summary-loading">Bita no pudo leer la bandeja; igual puedes preguntarle.</p>
                  ) : null}
                </section>
                <section className="bita-block">
                  <h3 className="bita-label">Pregúntale</h3>
                  <div className="bita-questions">
                    {suggestedQuestions(screen).map(question => (
                      <button key={question} type="button" onClick={() => void send(question)} disabled={sending}>
                        {question}
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            )}
            {entries.map(entry =>
              entry.role === 'user' ? (
                <div key={entry.id} className="bita-message mine">
                  <span className="sr-only">Tú: </span>
                  {entry.content}
                </div>
              ) : (
                <div key={entry.id} className="bita-turn">
                  <div className="bita-row">
                    <BitaAvatar size={28} />
                    <div className="bita-message hers">
                      <span className="sr-only">{ASSISTANT_NAME}: </span>
                      <TextWithLinks text={entry.content} onOpenTicket={openTicket} onOpenKnowledge={onOpenKnowledge} />
                    </div>
                  </div>
                  {entry.actions && entry.actions.length > 0 && (
                    <div className="bita-offers">
                      {entry.actions.map(offer =>
                        offer.kind === 'company_report' ? (
                          <BitaReportDownload key={`${offer.companyId}:${offer.month}`} offer={offer} />
                        ) : (
                          <BitaActionCard
                            key={offer.id}
                            offer={offer}
                            knownVersion={versions[offer.ticketId]}
                            onOpenTicket={openTicket}
                            onDone={(ticketId, version) => {
                              if (version !== null) setVersions(current => ({ ...current, [ticketId]: version }));
                              onTicketChanged?.();
                            }}
                          />
                        ),
                      )}
                    </div>
                  )}
                </div>
              ),
            )}
            {sending && (
              <div className="bita-status" role="status">
                <span className="bita-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{ASSISTANT_NAME} está revisando los tickets</span>
              </div>
            )}
            {error && (
              <div className="bita-error" role="alert">
                {error}
              </div>
            )}
          </div>

          <form className="bita-form" onSubmit={onSubmit}>
            <div className="bita-composer">
              <textarea
                ref={field}
                value={text}
                rows={1}
                maxLength={MAX_LENGTH}
                placeholder={`Escríbele a ${ASSISTANT_NAME}`}
                aria-label="Tu pregunta"
                onChange={event => setText(event.target.value)}
                onKeyDown={onFieldKey}
              />
              <button type="submit" className="bita-send" disabled={sending || !text.trim()}>
                <Send size={16} aria-hidden="true" />
                <span className="sr-only">Enviar</span>
              </button>
            </div>
          </form>
          <div className="bita-footer">
            {remainingNotice(remaining)}
            {ASSISTANT_NAME} puede equivocarse: revisa el ticket antes de actuar.
          </div>
        </section>
      )}
    </>
  );
}
