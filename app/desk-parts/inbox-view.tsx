'use client';
import { normalizeTeamFilters, useTeamFilters } from '@/hooks/use-team-filters';
import { FAULT_GROUPS } from '../../lib/ticket-category-model';
import { isActive } from '../../lib/ticket-status';
import { type TicketFilters, useTicketSearch } from '@/hooks/use-ticket-search';
import {
  ArrowDownToLine,
  ArrowRight,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Filter,
  Inbox,
  LoaderCircle,
  Lock,
  Plus,
  Search,
  UserRound,
  Users,
  Zap,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useOverviewScope } from '@/hooks/use-overview-scope';
import {
  ELEVATED_CARD,
  OVERVIEW_CARDS,
  OVERVIEW_SCOPES,
  overviewCount,
  overviewFilters,
  type OverviewScope,
  type OverviewTarget,
} from '../../lib/overview-cards';
import { type Member, type Ticket, type Workspace } from '../../lib/types';
import { TicketPagination } from '../ticket-pagination';
import { SavedViewPicker } from '../work-organization';
import {
  PRIORITY,
  updatedLabel,
  SlaChip,
  AssigneeBadge,
  Cifra,
  Status,
  Priority,
  SearchShortcut,
  Empty,
  Stat,
  DeskLink,
  View,
  ConfirmDialog,
} from './shared';
import { Combobox } from '../combobox';
import { Overview } from './overview';
import { TicketCards } from './ticket-cards';
import { ClassifyBackfill } from '../classify-backfill';
import { EmptyState, SkeletonList, SkeletonTable } from '../estados';
import { useRowExit } from '@/hooks/use-row-exit';
import { TicketDispenser } from '../talon';
import { ticketNumber } from '../../lib/ticket-number';
import { lastAttendedId } from '../../lib/ticket-talon';
import { useCascada, useLlegadas, useSegThumb } from '@/hooks/use-movimiento';

// The question before solving the selection, in singular for one ticket: «Vas a marcar 1 ticket como
// solucionado. Al cliente…» or «Vas a marcar 3 tickets como solucionados. A cada cliente…».
function resolveQuestion(selected: number) {
  const one = selected === 1;
  const count = one ? '1 ticket' : `${selected} tickets`;
  return {
    title: 'Marcar como solucionados',
    confirm: `Solucionar ${count}`,
    description: `Vas a marcar ${count} como ${one ? 'solucionado' : 'solucionados'}. ${one ? 'Al cliente' : 'A cada cliente'} se le pedirá que evalúe la atención, y eso no se puede deshacer.`,
  };
}
function bulkQuestion(kind: 'resolved' | 'closed' | null, selected: number) {
  return kind === 'closed' ? closeQuestion(selected) : resolveQuestion(selected);
}
/** The bulk bar offers solving, or closing when every selected ticket is already solved. */
function BulkFinishButton({
  allSolved,
  busy,
  ask,
}: {
  allSolved: boolean;
  busy: boolean;
  ask: (kind: 'resolved' | 'closed') => void;
}) {
  return allSolved ? (
    <button disabled={busy} onClick={() => ask('closed')}>
      <Lock size={16} />
      Cerrar seleccionados
    </button>
  ) : (
    <button disabled={busy} onClick={() => ask('resolved')}>
      <CheckCheck size={16} />
      Marcar como solucionados
    </button>
  );
}
/** How each card of the Resumen looks: the icon and colour of the Stat system, and its line under the number. */
type CardLook = { icon: ReactNode; color: string; detail: (n: number, scope: OverviewScope) => string };
const CARD_LOOK: Record<string, CardLook> = {
  unassigned: {
    icon: <Clock3 size={19} />,
    color: 'amber',
    detail: (n, scope) => {
      // «Mis tickets» are assigned to me: none of them is waiting for a responsible.
      if (scope === 'mine') return 'Tus tickets siempre tienen responsable';
      return n ? 'Esperan un responsable' : 'Todo tiene responsable';
    },
  },
  inprogress: { icon: <Inbox size={19} />, color: 'blue', detail: () => 'Con alguien trabajando en ellos' },
  resolved: { icon: <CheckCircle2 size={19} />, color: 'green', detail: () => 'Tickets solucionados' },
  overdue: {
    icon: <Zap size={19} />,
    color: 'danger',
    detail: n => (n ? 'Necesitan tu atención' : 'Todo dentro del plazo'),
  },
};
const EXTRA_QUEUES: Record<string, { label: string; count: string }> = {
  mine: { label: 'Mis tickets', count: 'mine' },
  overdue: { label: 'SLA vencido', count: 'overdue' },
  open: { label: 'Activos', count: 'active' },
};
/**
 * «Ver N tickets en la bandeja» opens «Activos» with «Alta o urgente»: the pressed tab names that list and counts it
 * like the other tabs (the whole reach, before any other filter), so it matches the link of «Todo el espacio».
 */
const ELEVATED_TAB = { label: 'Prioridad alta', count: 'elevated' };
const SCOPE_ICONS: Record<OverviewScope, ReactNode> = {
  mine: <UserRound size={16} aria-hidden="true" />,
  all: <Users size={16} aria-hidden="true" />,
};
/** Closing is the step after solving (lib/ticket-status.ts), so it is offered only when every ticket is solved. */
function closeQuestion(selected: number) {
  const one = selected === 1;
  const count = one ? '1 ticket' : `${selected} tickets`;
  return {
    title: 'Cerrar tickets',
    confirm: `Cerrar ${count}`,
    description: `Vas a cerrar ${count} ya ${one ? 'solucionado' : 'solucionados'}. Un ticket cerrado solo se puede reabrir.`,
  };
}
export function InboxView({
  view,
  data,
  busy,
  isAdmin,
  now,
  counts,
  search,
  setSearch,
  teamFilters,
  updateTeamFilters,
  queue,
  priority,
  department,
  setQueue,
  setPriority,
  setDepartment,
  showFilters,
  setShowFilters,
  setSelected,
  visibleSelected,
  filtered,
  leaving,
  searchResults,
  searchRef,
  staffMembers,
  exportCsv,
  exporting,
  resolveSelected,
  loadDemo,
  setCreate,
  openTicket,
  go,
  refresh,
}: {
  view: View;
  data: Workspace;
  busy: boolean;
  isAdmin: boolean;
  now: number;
  counts: Record<string, number>;
  search: string;
  setSearch: (value: string) => void;
  teamFilters: ReturnType<typeof useTeamFilters>['filters'];
  updateTeamFilters: ReturnType<typeof useTeamFilters>['update'];
  queue: string;
  priority: string;
  department: string;
  setQueue: (value: string) => void;
  setPriority: (value: string) => void;
  setDepartment: (value: string) => void;
  showFilters: boolean;
  setShowFilters: (value: boolean) => void;
  setSelected: (ids: number[]) => void;
  visibleSelected: number[];
  filtered: Ticket[];
  /** Tickets leaving the queue after a bulk solve/close: they fade, close their gap and stay hidden (hooks/use-row-exit). */
  leaving: ReadonlySet<number>;
  searchResults: ReturnType<typeof useTicketSearch>;
  searchRef: RefObject<HTMLInputElement | null>;
  staffMembers: Member[];
  exportCsv: () => Promise<void>;
  exporting: boolean;
  resolveSelected: (status?: 'resolved' | 'closed') => Promise<boolean>;
  loadDemo: () => Promise<boolean>;
  setCreate: (value: boolean) => void;
  openTicket: (ticket: Ticket) => void;
  go: (view: View) => void;
  refresh: () => Promise<unknown>;
}) {
  // The ticket table needs about 800 px. Next to the rail (232 px, or 214 px on
  // tablets) that only fits from 1024 px up; narrower windows get the same cards
  // the phone uses, instead of pushing the whole page sideways.
  const narrow = useMediaQuery('(max-width: 1023px)');
  // Solucionar no tiene «Deshacer» (canUndo en lib/ticket-overlay.ts: pide la
  // evaluación al cliente). Varios a la vez se confirman antes, como manda la
  // Fase 5b para lo que no tiene vuelta atrás.
  const [confirming, setConfirming] = useState<'resolved' | 'closed' | null>(null);
  // If the selection empties while the question is open (another agent solved them, the view refreshed), the
  // question goes away for good: it must not pop up again on the next ticket ticked.
  if (confirming && visibleSelected.length === 0) setConfirming(null);
  const allSolved = visibleSelected.every(id =>
    filtered.some(ticket => ticket.id === id && ticket.status === 'resolved'),
  );
  const question = bulkQuestion(confirming, visibleSelected.length);
  // After «Marcar como solucionados» (or the bar's «Cancelar») the bar and its buttons are gone, and focus would
  // fall to nothing (<body>). Focus goes to the active queue tab, the head of the list, which stays put while the list
  // refreshes; the «N tickets solucionados» notice in the status region says what happened.
  const ticketPanel = useRef<HTMLElement>(null);
  // Nobody waiting: the queues of open work are empty with no search or filter narrowing them. The last attended
  // number comes from the tickets already loaded (the newest page); without a finished one the line is left out.
  const waitingQueue =
    ['unassigned', 'inprogress'].includes(queue) &&
    !search.trim() &&
    priority === 'all' &&
    department === 'all' &&
    teamFilters.category === 'all' &&
    teamFilters.company === 'all' &&
    teamFilters.agent === 'all';
  const lastAttended = lastAttendedId(data.tickets);
  // Un ticket que llega por el feed en vivo mientras se mira esta vista sale impreso, en la tabla y en las tarjetas.
  const arrived = useLlegadas(filtered, searchResults.viewKey, searchResults.loading, now);
  // La primera carga entra en cascada (@daybook/design 0.11); lo que llega después, no.
  const cascade = useCascada(filtered, searchResults.loading, view === 'inbox');
  const rowIn = (id: number) =>
    cascade.has(id) && !arrived.has(id)
      ? { className: 'db-row-in', style: { '--db-i': cascade.get(id) } as CSSProperties }
      : null;
  // El subrayado de la pestaña marcada se desliza a la nueva (.db-seg-thumb--line).
  const tabLine = useSegThumb(queue);
  const [listFocus, setListFocus] = useState(0);
  const [barFocus, setBarFocus] = useState(0);
  useEffect(() => {
    if (barFocus) ticketPanel.current?.querySelector<HTMLElement>('.bulk-bar button')?.focus();
  }, [barFocus]);
  const measureRow = useCallback(
    (id: number) =>
      ticketPanel.current?.querySelector<HTMLElement>(`[data-row-id="${id}"]`)?.getBoundingClientRect().height ?? 0,
    [],
  );
  const { exitOf, onExitAnimationEnd } = useRowExit(leaving, measureRow);
  useEffect(() => {
    if (listFocus) ticketPanel.current?.querySelector<HTMLElement>('.queue-tabs [aria-pressed="true"]')?.focus();
  }, [listFocus]);
  const viewerId = data.viewer?.id ?? '';
  const { scope, choose: chooseScope } = useOverviewScope(data.viewer?.id);
  // A card (or «Ver en la bandeja») opens the inbox on its list with nothing else narrowing it: no search, no saved
  // priority, company, agent, department or category. So the list totals exactly the number on the card.
  const openOverviewList = (target: Pick<OverviewTarget, 'queue' | 'priority'>) => {
    go('inbox');
    setSearch('');
    updateTeamFilters(overviewFilters(target, scope, viewerId));
    setSelected([]);
  };
  // The pressed tab of a queue without a tab of its own (below); «Prioridad alta» when the list is that link's.
  const extraQueue =
    queue === ELEVATED_CARD.queue && priority === ELEVATED_CARD.priority
      ? ELEVATED_TAB
      : Object.hasOwn(EXTRA_QUEUES, queue)
        ? EXTRA_QUEUES[queue]
        : null;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{view === 'inbox' ? 'Bandeja de entrada' : 'Resumen'}</h1>
        </div>
        <div className="heading-actions">
          <button className="secondary" disabled={busy || exporting} aria-busy={exporting} onClick={exportCsv}>
            {exporting ? <LoaderCircle size={16} className="spin" /> : <ArrowDownToLine size={16} />}
            {exporting ? 'Exportando…' : 'Exportar'}
          </button>
          <button className="primary" disabled={busy} onClick={() => setCreate(true)}>
            <Plus size={17} />
            Nuevo ticket
          </button>
        </div>
      </div>
      {/* The inbox's tabs already count each queue: the cards stay in «Resumen», so the list starts near the top. */}
      {view === 'overview' && (
        <>
          <div className="overview-scope" role="group" aria-label="Alcance del Resumen">
            {OVERVIEW_SCOPES.map(option => (
              <button
                type="button"
                key={option.value}
                aria-pressed={scope === option.value}
                onClick={() => chooseScope(option.value)}
              >
                {SCOPE_ICONS[option.value]}
                {option.label}
              </button>
            ))}
          </div>
          {/* Each card opens its queue with the same number (lib/overview-cards.ts): a real button over the card. */}
          <div className="stats">
            {OVERVIEW_CARDS.map(card => (
              <Stat
                key={card.queue}
                label={card.label}
                value={overviewCount(counts, card, scope)}
                icon={CARD_LOOK[card.queue].icon}
                detail={CARD_LOOK[card.queue].detail(overviewCount(counts, card, scope), scope)}
                color={CARD_LOOK[card.queue].color}
                onClick={() => openOverviewList(card)}
              />
            ))}
          </div>
        </>
      )}
      {view === 'overview' ? (
        <Overview
          data={data}
          now={now}
          scope={scope}
          elevatedTotal={overviewCount(counts, ELEVATED_CARD, scope)}
          onOpen={openTicket}
          onShowAll={() => openOverviewList(ELEVATED_CARD)}
        />
      ) : (
        <div className="inbox-grid">
          <section className="ticket-panel" ref={ticketPanel}>
            {data.evolution?.features.organization && (
              <SavedViewPicker
                key={data.viewer!.id}
                memberId={data.viewer!.id}
                filters={{
                  q: search,
                  queue: queue as TicketFilters['queue'],
                  priority: priority as TicketFilters['priority'],
                  department,
                  category: teamFilters.category,
                  company: teamFilters.company,
                  agent: teamFilters.agent,
                }}
                onApply={filters => {
                  setSearch(filters.q || '');
                  updateTeamFilters(normalizeTeamFilters(filters));
                  setSelected([]);
                }}
              />
            )}
            <div className="queue-tabs db-seg">
              <span ref={tabLine} className="db-seg-thumb db-seg-thumb--line" aria-hidden="true" />
              {(
                [
                  ['all', 'Todos', counts.all],
                  ['unassigned', 'Sin asignar', counts.unassigned],
                  ['inprogress', 'En proceso', counts.inProgress],
                  ['resolved', 'Solucionados', counts.resolved],
                  ['closed', 'Cerrados', counts.closed],
                ] as [string, string, number][]
              ).map(([k, v, count]) => (
                <button
                  key={k}
                  className={queue === k ? 'active' : ''}
                  aria-pressed={queue === k}
                  onClick={() => {
                    setQueue(k);
                    setSelected([]);
                  }}
                >
                  {v}
                  <span>
                    <Cifra value={count} />
                  </span>
                </button>
              ))}
              {/* Queues without a tab of their own, reached from the rail or the Resumen («Activos» is the link of
                  «Prioridad alta»): shown pressed while they are the list. */}
              {extraQueue && (
                <button className="active" aria-pressed="true">
                  {extraQueue.label}
                  <span>
                    <Cifra value={counts[extraQueue.count] ?? 0} />
                  </span>
                </button>
              )}
              {/* Only overdue work asks for attention: the shortcut that the «SLA vencido» card used to be. */}
              {queue !== 'overdue' && counts.overdue > 0 && (
                <button
                  className="queue-overdue"
                  aria-pressed="false"
                  onClick={() => {
                    setQueue('overdue');
                    setSelected([]);
                  }}
                >
                  <Zap size={14} aria-hidden="true" />
                  SLA vencido
                  <span>
                    <Cifra value={counts.overdue} />
                  </span>
                </button>
              )}
            </div>
            <div className="table-tools">
              <label className="search-box">
                <Search size={17} />
                <input
                  ref={searchRef}
                  aria-label="Buscar tickets"
                  placeholder="Buscar en tickets y conversaciones…"
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setSelected([]);
                  }}
                />
                <SearchShortcut />
              </label>
              <button
                className={`secondary filter-button ${showFilters ? 'selected' : ''}`}
                onClick={() => setShowFilters(!showFilters)}
              >
                <Filter size={15} />
                Filtros
                {(priority !== 'all' ||
                  department !== 'all' ||
                  teamFilters.category !== 'all' ||
                  teamFilters.company !== 'all' ||
                  teamFilters.agent !== 'all') && <span className="filter-dot" />}
              </button>
            </div>
            {(showFilters ||
              priority !== 'all' ||
              department !== 'all' ||
              teamFilters.category !== 'all' ||
              teamFilters.company !== 'all' ||
              teamFilters.agent !== 'all') && (
              <div className="filter-row">
                <select
                  aria-label="Filtrar por prioridad"
                  value={priority}
                  onChange={e => {
                    setPriority(e.target.value);
                    setSelected([]);
                  }}
                >
                  <option value="all">Todas las prioridades</option>
                  <option value="elevated">Alta o urgente</option>
                  {Object.entries(PRIORITY).map(([k, v]) => (
                    <option value={k} key={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filtrar por departamento"
                  value={department}
                  onChange={e => {
                    setDepartment(e.target.value);
                    setSelected([]);
                  }}
                >
                  <option value="all">Todos los departamentos</option>
                  {data.settings.departments.map(a => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
                <select
                  aria-label="Filtrar por categoría"
                  value={teamFilters.category}
                  onChange={e => {
                    updateTeamFilters({ ...teamFilters, category: e.target.value });
                    setSelected([]);
                  }}
                >
                  <option value="all">Todas las categorías</option>
                  {FAULT_GROUPS.map(group => (
                    <option key={group.id} value={group.id}>
                      {group.label}
                    </option>
                  ))}
                  <option value="requests">Solo requerimientos</option>
                  <option value="unclassified">Sin clasificar</option>
                </select>
                <Combobox
                  compact
                  ariaLabel="Filtrar por empresa"
                  value={teamFilters.company}
                  onChange={value => {
                    updateTeamFilters({ ...teamFilters, company: value });
                    setSelected([]);
                  }}
                  options={[
                    { value: 'all', label: 'Todas las empresas' },
                    { value: 'none', label: 'Sin empresa' },
                    ...(data.companies ?? []).map(company => ({ value: company.id, label: company.name })),
                  ]}
                />
                <Combobox
                  compact
                  ariaLabel="Filtrar por agente"
                  value={teamFilters.agent}
                  onChange={value => {
                    updateTeamFilters({ ...teamFilters, agent: value });
                    setSelected([]);
                  }}
                  options={[
                    { value: 'all', label: 'Todos los agentes' },
                    { value: 'none', label: 'Sin asignar' },
                    ...staffMembers.map(member => ({ value: member.id, label: member.name, hint: member.email })),
                  ]}
                />
                <button
                  className="text-button"
                  onClick={() => {
                    setSearch('');
                    updateTeamFilters({
                      ...teamFilters,
                      company: 'all',
                      agent: 'all',
                      priority: 'all',
                      department: 'all',
                      category: 'all',
                    });
                    setSelected([]);
                  }}
                >
                  Limpiar
                </button>
              </div>
            )}
            {isAdmin && data.viewer && (
              <ClassifyBackfill memberId={data.viewer.id} onApplied={() => void refresh().catch(() => undefined)} />
            )}
            {visibleSelected.length > 0 && (
              <div className="bulk-bar">
                <strong>
                  {visibleSelected.length} {visibleSelected.length === 1 ? 'seleccionado' : 'seleccionados'}
                </strong>
                <BulkFinishButton allSolved={allSolved} busy={busy} ask={setConfirming} />
                <button
                  onClick={() => {
                    // The bar goes away with this button: focus goes to the head of the list, not to <body>.
                    setSelected([]);
                    setListFocus(count => count + 1);
                  }}
                >
                  Cancelar
                </button>
              </div>
            )}
            {confirming && visibleSelected.length > 0 && (
              <ConfirmDialog
                title={question.title}
                description={question.description}
                confirmLabel={question.confirm}
                onClose={() => setConfirming(null)}
                onConfirm={() => {
                  // Optimistic (desk.tsx): the dialog and the bar close now and focus goes to the head of the list;
                  // tickets that fail come back selected, with the notice naming them.
                  setConfirming(null);
                  setListFocus(count => count + 1);
                  void resolveSelected(confirming).then(solved => {
                    // Some failed: the bar is back with them, and focus goes to its button to try again.
                    if (!solved) setBarFocus(count => count + 1);
                  });
                }}
              />
            )}
            {counts.all === 0 ? (
              // La bandeja vacía: el dispensador de números en vez del sobre, con el vacío común de la familia.
              <EmptyState
                className="inbox-empty"
                icon={<TicketDispenser />}
                title="Nadie esperando"
                action={
                  <>
                    <div className="inbox-empty-actions">
                      <button className="primary" disabled={busy} onClick={() => setCreate(true)}>
                        <Plus size={16} />
                        Crear mi primer ticket
                      </button>
                      {isAdmin && (
                        <button className="text-button" disabled={busy} onClick={loadDemo}>
                          Cargar ejemplos <ArrowRight size={15} />
                        </button>
                      )}
                    </div>
                    {isAdmin && <small>Los ejemplos son datos ficticios y se guardarán en tu espacio.</small>}
                  </>
                }
              />
            ) : searchResults.error ? (
              <p className="ticket-search-feedback" role="alert">
                {searchResults.error}
              </p>
            ) : searchResults.loading && filtered.length === 0 ? (
              narrow ? (
                <SkeletonList label="Buscando tickets y conversaciones…" rows={4} lines={1} />
              ) : (
                <SkeletonTable label="Buscando tickets y conversaciones…" rows={8} columns={5} />
              )
            ) : filtered.length === 0 && waitingQueue && counts.active === 0 ? (
              <EmptyState
                className="inbox-empty"
                icon={<TicketDispenser number={lastAttended} />}
                title="Nadie esperando"
                text={
                  lastAttended !== null && (
                    <>
                      Último atendido: <span className="inbox-empty-number">{ticketNumber(lastAttended)}</span>
                    </>
                  )
                }
              />
            ) : filtered.length === 0 ? (
              <Empty title="No hay tickets en esta vista">Prueba otra búsqueda o ajusta los filtros.</Empty>
            ) : narrow ? (
              <TicketCards
                tickets={filtered}
                selected={visibleSelected}
                setSelected={setSelected}
                now={now}
                onOpen={openTicket}
                arrived={arrived}
                rowIn={rowIn}
                exitOf={exitOf}
                onExitAnimationEnd={onExitAnimationEnd}
              />
            ) : (
              <div className="table-scroll">
                <table className="ticket-table">
                  <thead>
                    <tr>
                      <th className="check-cell">
                        <input
                          type="checkbox"
                          aria-label="Seleccionar tickets de esta vista"
                          checked={filtered.length > 0 && filtered.every(t => visibleSelected.includes(t.id))}
                          onChange={e => setSelected(e.target.checked ? filtered.map(t => t.id) : [])}
                        />
                      </th>
                      <th>Ticket y solicitante</th>
                      <th>Estado</th>
                      <th>Prioridad</th>
                      <th>Responsable</th>
                      <th>Plazo</th>
                      <th>
                        <span className="sr-only">Abrir ticket</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(t => {
                      const exit = exitOf(t.id);
                      if (exit?.phase === 'gone') return null;
                      // Invisible by now: a spacer the row's height closes the gap (app/fluidez.css).
                      if (exit?.phase === 'collapse')
                        return (
                          <tr
                            key={t.id}
                            className="row-exit-spacer"
                            aria-hidden="true"
                            onAnimationEnd={event => onExitAnimationEnd(t.id, event)}
                          >
                            <td colSpan={7}>
                              <div style={{ '--row-h': `${exit.height}px` } as CSSProperties} />
                            </td>
                          </tr>
                        );
                      const enter = arrived.has(t.id) ? 'is-printed' : rowIn(t.id)?.className;
                      return (
                        <tr
                          key={t.id}
                          data-row-id={t.id}
                          className={exit ? 'is-leaving' : enter}
                          style={exit ? undefined : rowIn(t.id)?.style}
                          inert={exit ? true : undefined}
                          onAnimationEnd={exit ? event => onExitAnimationEnd(t.id, event) : undefined}
                        >
                          <td className="check-cell">
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar ticket ${ticketNumber(t.id)}`}
                              checked={visibleSelected.includes(t.id)}
                              onChange={e =>
                                setSelected(
                                  e.target.checked
                                    ? [...visibleSelected, t.id]
                                    : visibleSelected.filter(id => id !== t.id),
                                )
                              }
                            />
                          </td>
                          <td className="subject-cell">
                            <DeskLink to={{ ticketId: t.id }} onNavigate={() => openTicket(t)}>
                              <span>
                                <span className="ticket-number">{ticketNumber(t.id)}</span>
                                {t.subject}
                              </span>
                              <small>
                                {t.requesterName}
                                <i /> {t.department}
                              </small>
                            </DeskLink>
                          </td>
                          <td>
                            <Status ticket={t} />
                          </td>
                          <td>
                            <Priority priority={t.priority} />
                          </td>
                          <td>
                            <div className="assignee">
                              <AssigneeBadge name={t.assignee} />
                            </div>
                          </td>
                          <td className="time-cell">
                            {isActive(t.status) ? <SlaChip ticket={t} now={now} /> : <span>—</span>}
                            <small>{updatedLabel(t.updatedAt, now)}</small>
                          </td>
                          <td>
                            <button
                              className="icon-button"
                              onClick={() => openTicket(t)}
                              aria-label={`Abrir ticket ${ticketNumber(t.id)}`}
                              tabIndex={-1}
                            >
                              <ChevronRight size={16} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <TicketPagination
              index={searchResults.index}
              shown={filtered.length}
              total={searchResults.total}
              nextCursor={searchResults.nextCursor}
              previous={() => {
                setSelected([]);
                searchResults.previous();
              }}
              next={() => {
                setSelected([]);
                searchResults.next();
              }}
              loading={searchResults.loading}
            />
          </section>
        </div>
      )}
    </>
  );
}
