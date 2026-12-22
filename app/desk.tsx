'use client';
import { useTeamFilters } from '@/hooks/use-team-filters';
import { WorkspaceFooterName } from './brand';
import { BrandStyle } from './brand-style';
import { CompanyBar, companyLogo, DAYBOOK_CREDIT } from './company-bar';
import { normalizeBrand } from '@/lib/brand-theme';
import { useTicketAlerts } from '@/hooks/use-ticket-alerts';
import { type TicketFilters, useTicketConversation, useTicketSearch } from '@/hooks/use-ticket-search';
import { useWorkspace } from '@/hooks/use-workspace';
import { disconnectPushOnSignOut } from '@/lib/push-client';
import { visibleTicketSelection } from '@/lib/ticket-selection';
import { currentWorkspaceId } from '@/lib/workspace-client';
import { workspaceHome, workspaceIdFromPath } from '@/lib/workspace-model';
import { AlertTriangle, CheckCircle2, ChevronRight, LoaderCircle, Menu, Search, ShieldCheck, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  applyQueueOverlay,
  beginBulk,
  EMPTY_QUEUE_OVERLAY,
  pruneQueueOverlay,
  rollbackBulk,
  type BulkStatus,
  type QueueOverlay,
} from '@/lib/queue-overlay';
import { ROW_EXIT_WAIT_MS } from '@/hooks/use-row-exit';
import { useMediaQuery } from '@/hooks/use-media-query';
import { leaveTicket, navigateDesk, parseDeskLocation } from '@/lib/desk-url';
import {
  adoptConfirmed,
  applyOverlay,
  beginChange,
  canUndo,
  changeMessage,
  isSaving,
  previousValues,
  settleChange,
  type Overlay,
  type TicketPatch,
} from '@/lib/ticket-overlay';
import { type Message, type Ticket, type Workspace } from '../lib/types';
import ClientPortal from './client-portal';
import { LiveStatus } from './live-status';
import { PortalNotices } from './portal-notices';
import { TicketAlerts } from './ticket-alerts';
import { CONTENT_ID, SkipLink } from './skip-link';
import {
  View,
  request,
  Modal,
  PRIORITY,
  views,
  Avatar,
  ReplyTarget,
  SignOutDialog,
  BitaShortcut,
  type SendMessage,
} from './desk-parts/shared';
import { BitaAvatar } from './bita-avatar';
import { isFinished, statusLabel } from '../lib/ticket-status';
import { ticketNumber } from '../lib/ticket-number';
import { spreadsheetCsv } from '../lib/spreadsheet-csv';
import { spreadsheetDateTime } from '../lib/date-format';
import { elapsedLabel } from '../lib/ticket-talon';
import { PunchedTicket, TicketDispenser } from './talon';
import { CounterBackground } from './fondo-meson';
import { faultLabel, requirementLabel, storedCategory } from '../lib/ticket-category-model';
import { TicketView } from './desk-parts/ticket-view';
import { InboxView } from './desk-parts/inbox-view';
import { SectionView } from './desk-parts/section-view';
import { Sidebar } from './desk-parts/sidebar';
import { AccountView } from './desk-parts/account-view';
import { useThemePreference } from './evolution-controls';
import { TicketForm } from './desk-parts/ticket-form';
import type { BitaRequest } from './bita';
import { SkeletonList } from './estados';

// Bita's chat is only downloaded when the server offers it to this person.
const Bita = dynamic(() => import('./bita'), { ssr: false });

/** How long the notice takes to fade before it leaves (`.toast.is-leaving` in app/adentro.css). */
const TOAST_EXIT_MS = 200;
/** Texts of the bulk bar's two actions: solve, and close tickets already solved. */
const BULK_WORDS = {
  resolved: {
    one: 'Ticket solucionado',
    many: 'tickets solucionados',
    done: 'Se solucionaron',
    failed: 'No se pudieron solucionar',
  },
  closed: { one: 'Ticket cerrado', many: 'tickets cerrados', done: 'Se cerraron', failed: 'No se pudieron cerrar' },
} as const;
/** What the «Ticket solucionado» notice draws: the ticket's real number, subject and data, and the state it left. */
type SolvedMoment = { key: number; id: number; subject: string; meta: string; before: string };
function solvedMomentFor(ticket: Ticket, companies: Workspace['companies'], key: number): SolvedMoment {
  const company = companies.find(item => item.id === ticket.customerCompanyId)?.name;
  return {
    key,
    id: ticket.id,
    subject: ticket.subject,
    meta: [company || ticket.requesterName, ticket.department, elapsedLabel(ticket.createdAt, Date.now())]
      .filter(Boolean)
      .join(' · '),
    before: statusLabel(ticket),
  };
}
/**
 * The family notice. With a solved ticket the talón goes in a slot above the usual row (icon, text, «Deshacer»); the
 * drawing is aria-hidden, so the region still announces only the notice's text.
 */
function ToastFrame({
  moment,
  leaving,
  children,
}: {
  moment: SolvedMoment | null;
  /** Los últimos 200 ms: el aviso se funde antes de desmontarse (app/adentro.css). */
  leaving: boolean;
  children: ReactNode;
}) {
  const out = leaving ? ' is-leaving' : '';
  if (!moment) return <div className={`toast${out}`}>{children}</div>;
  return (
    <div className={`toast toast--dibujo${out}`}>
      <div className="toast-dibujo" aria-hidden="true">
        <PunchedTicket
          key={moment.key}
          id={moment.id}
          subject={moment.subject}
          meta={moment.meta}
          before={moment.before}
          after="Solucionado"
          play
        />
      </div>
      <div className="toast-fila">{children}</div>
    </div>
  );
}
export default function Desk({
  displayName,
  email,
  assistant = false,
}: {
  displayName: string;
  email: string;
  /** Bita, the staff assistant: decided on the server (flag, key, owner/admin of the main space). */
  assistant?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Inside a ticket the tab says which one: «#0008 · Asunto — Daybook Ticket» (set once the ticket is known, below).
  const [pageTitle, setPageTitle] = useState<string | undefined>(undefined);
  const alerts = useTicketAlerts(pageTitle);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const { data, loading, loadError, connection, refresh } = useWorkspace(alerts.receive);
  const [busy, setBusy] = useState(false),
    // Exporting only reads: it gets its own state so the desk keeps working
    // (navigation, opening tickets) and does not announce «Guardando…».
    [exporting, setExporting] = useState(false),
    [error, setError] = useState(''),
    [toast, setToast] = useState('');
  const location = useMemo(() => parseDeskLocation(searchParams), [searchParams]);
  const requestedView = location.view,
    ticketId = location.ticketId;
  const [search, setSearch] = useState(''),
    [showFilters, setShowFilters] = useState(false),
    [mobile, setMobile] = useState(false);
  const narrow = useMediaQuery('(max-width: 750px)');
  const drawerOpen = mobile && narrow;
  const closeMenu = useCallback(() => setMobile(false), []);
  // Leaving the narrow layout closes the drawer, so it does not reopen by itself when the window shrinks again.
  const [wasNarrow, setWasNarrow] = useState(narrow);
  if (narrow !== wasNarrow) {
    setWasNarrow(narrow);
    if (!narrow) setMobile(false);
  }
  const [create, setCreate] = useState(false),
    [selected, setSelected] = useState<number[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const isAdmin = data.viewer?.role === 'owner' || data.viewer?.role === 'admin';
  // Marca por empresa: the colour and the look of this workspace (lib/brand-theme.ts fills what an old row lacks).
  const brand = normalizeBrand(data.settings.brand),
    corporate = brand.style === 'corporate',
    companyName = data.workspaceName || data.settings.brandName;
  // «Mis espacios» sabe de qué espacio vienes y ofrece volver a él. Sale de la ruta, igual en el servidor y en el
  // navegador, para no descuadrar la hidratación.
  const workspaceId = workspaceIdFromPath(usePathname() ?? '/'),
    workspacesHref = `/workspaces?from=${encodeURIComponent(workspaceId)}`,
    logo = companyLogo(brand, workspaceId);
  const bita = assistant && isAdmin;
  const [bitaRequest, setBitaRequest] = useState<BitaRequest>(null);
  // Bita opens from the topbar button (from 1024 px), the floating button (narrower) or Ctrl+J / ⌘J.
  const [bitaOpen, setBitaOpen] = useState(false);
  const bitaButton = useRef<HTMLButtonElement>(null);
  const askBita = useCallback(
    (text: string) => setBitaRequest(previous => ({ id: (previous?.id ?? 0) + 1, text })),
    [],
  );
  const { filters: teamFilters, update: updateTeamFilters } = useTeamFilters(data.viewer?.id);
  const { queue, priority, department } = teamFilters;
  const setQueue = (queue: string) => {
    updateTeamFilters({ ...teamFilters, queue });
    setSelected([]);
  };
  const setPriority = (priority: string) => updateTeamFilters({ ...teamFilters, priority });
  const setDepartment = (department: string) => updateTeamFilters({ ...teamFilters, department });
  const view =
    !isAdmin && ['team', 'settings', 'operations', 'metrics'].includes(requestedView) ? 'inbox' : requestedView;
  const viewerName = data.viewer?.name || displayName;
  // El tema de la persona: lo cambian el botón del pie del riel y Configuración › Apariencia.
  // (Un cliente ve el portal, que tiene su propio selector: aquí no se toca su tema.)
  const staffId = data.viewer && data.viewer.role !== 'client' ? data.viewer.id : undefined;
  const themePreference = useThemePreference(staffId, data.preferences?.theme || 'system');
  // `?view=security` es la dirección vieja de la seguridad de la cuenta: queda en Configuración.
  const legacySecurityAddress = Boolean(staffId) && searchParams.get('view') === 'security';
  useEffect(() => {
    if (legacySecurityAddress) navigateDesk({ view: 'account' }, 'replace');
  }, [legacySecurityAddress]);
  const staffMembers = data.members.filter(member => member.role !== 'client' && member.status === 'active');
  const clientMembers = data.members.filter(member => member.role === 'client' && member.status !== 'revoked');
  const [undoAction, setUndoAction] = useState<{ run: () => void } | null>(null);
  // «Ticket solucionado» lleva arriba el talón perforado (app/talon.tsx); los demás avisos van sin dibujo.
  const [solvedMoment, setSolvedMoment] = useState<SolvedMoment | null>(null);
  const momentSeq = useRef(0);
  // Each notice has its own number, so the same text twice in a row still gets its full time on screen.
  const [toastSeq, setToastSeq] = useState(0);
  const [toastLeaving, setToastLeaving] = useState(false);
  const notify = (message: string, undo: { run: () => void } | null = null, solved: Ticket | null = null) => {
    setUndoAction(undo);
    setSolvedMoment(solved ? solvedMomentFor(solved, data.companies, ++momentSeq.current) : null);
    setToast(message);
    setToastLeaving(false);
    setToastSeq(seq => seq + 1);
  };
  useEffect(() => {
    if (toast) {
      let gone: ReturnType<typeof setTimeout> | undefined;
      // A toast with "Deshacer" stays long enough to reach it. Then it fades for 200 ms and only then leaves.
      const t = setTimeout(
        () => {
          setToastLeaving(true);
          gone = setTimeout(() => {
            setToast('');
            setUndoAction(null);
            setSolvedMoment(null);
            setToastLeaving(false);
          }, TOAST_EXIT_MS);
        },
        undoAction ? 10_000 : 4000,
      );
      return () => {
        clearTimeout(t);
        clearTimeout(gone);
      };
    }
  }, [toast, undoAction, solvedMoment, toastSeq]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        navigateDesk({ view: 'inbox' });
        searchRef.current?.focus();
      } else if (bita && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setBitaOpen(open => !open);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [bita]);
  // `undo`: la acción se pudo revertir y el aviso ofrece «Deshacer» 10 s (Fase 5).
  const run = async (fn: () => Promise<unknown>, message: string, undo?: { run: () => void }) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      try {
        await refresh();
      } catch {
        setError('Cambio guardado. La vista se actualizará sola; no lo reenvíes.');
      }
      notify(message, undo ?? null);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo completar la acción. Intenta de nuevo.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  // Moving around never waits for a save: whatever is being saved finishes on its own and its notice still arrives.
  const go = (v: View) => {
    if (!isAdmin && ['team', 'settings', 'operations', 'metrics'].includes(v)) return;
    navigateDesk({ view: v });
    setSearch('');
    setMobile(false);
    setSelected([]);
  };
  const openTicket = (ticket: Ticket) => {
    navigateDesk({ ticketId: ticket.id });
  };
  // «Mi disponibilidad» in the rail: Configuración, scrolled to the availability card with focus on its heading.
  // A one-shot signal: AccountView clears it as soon as it takes it, so a later visit to Configuración (by the rail,
  // the address or «atrás») opens at the top like any other view.
  const [availabilityFocus, setAvailabilityFocus] = useState(0);
  const openAvailability = () => {
    go('account');
    setAvailabilityFocus(count => count + 1);
  };
  const consumeAvailabilityFocus = useCallback(() => setAvailabilityFocus(0), []);
  const tickets = data.tickets;
  const counts: Record<string, number> = {
    ...(data.ticketCounts ?? {
      all: tickets.length,
      active: 0,
      unassigned: 0,
      inProgress: 0,
      resolved: 0,
      closed: 0,
      mine: 0,
      overdue: 0,
      elevated: 0,
      mineInProgress: 0,
      mineResolved: 0,
      mineOverdue: 0,
      mineElevated: 0,
    }),
  };
  const feedKey = data.alertsPage?.snapshotAt;
  const searchResults = useTicketSearch(
    data.viewer?.id,
    {
      q: search,
      queue: queue as TicketFilters['queue'],
      priority: priority as TicketFilters['priority'],
      department,
      category: teamFilters.category,
      company: teamFilters.company,
      agent: teamFilters.agent,
    },
    feedKey,
    view === 'inbox' && data.viewer?.role !== 'client',
  );
  const accessKey = `${data.viewer?.id}:${data.viewer?.role}:${data.viewer?.customerCompanyId}:${data.viewer?.companyAccess}`;
  const [replyTarget, setReplyTarget] = useState<ReplyTarget>(null);
  const conversation = useTicketConversation(
    data.viewer?.id,
    accessKey,
    data.viewer?.role === 'client' ? null : ticketId,
    feedKey,
  );
  // Bulk solve/close is shown at once (lib/queue-overlay.ts): new states over the server's list, and the tickets that
  // no longer fit the queue leave with their animation until the server's list stops bringing them.
  const [queueOverlay, setQueueOverlay] = useState<QueueOverlay>(EMPTY_QUEUE_OVERLAY);
  const serverItems = searchResults.items;
  const [overlayCheckedFor, setOverlayCheckedFor] = useState(serverItems);
  if (overlayCheckedFor !== serverItems) {
    setOverlayCheckedFor(serverItems);
    setQueueOverlay(overlay => pruneQueueOverlay(overlay, serverItems));
  }
  const filtered = useMemo(() => applyQueueOverlay(serverItems, queueOverlay), [serverItems, queueOverlay]);
  const leavingIds = useMemo(() => new Set(queueOverlay.leaving), [queueOverlay.leaving]);
  const visibleSelected = visibleTicketSelection(
    selected,
    filtered.filter(ticket => !leavingIds.has(ticket.id)),
  );
  const [overlays, setOverlays] = useState<Record<number, Overlay>>({});
  const changeSeq = useRef(0);
  const loadedTicket = conversation.ticket;
  const current = useMemo(
    () => (loadedTicket ? applyOverlay(loadedTicket, overlays[loadedTicket.id]) : null),
    [loadedTicket, overlays],
  );
  const currentOverlay = current ? overlays[current.id] : undefined;
  const ticketTitle = current ? `${ticketNumber(current.id)} · ${current.subject} — Daybook Ticket` : undefined;
  if (ticketTitle !== pageTitle) setPageTitle(ticketTitle);
  const savingField = (key: keyof Ticket) => isSaving(currentOverlay, key);
  // Instant, per-field change: the screen updates first, the server confirms or the change is taken back.
  const changeTicket = async (ticket: Ticket, body: TicketPatch, offerUndo = true): Promise<boolean> => {
    const seq = ++changeSeq.current,
      keys = Object.keys(body),
      previous = previousValues(ticket, body);
    setError('');
    setOverlays(all => ({ ...all, [ticket.id]: beginChange(all[ticket.id], body, seq) }));
    try {
      const { ticket: saved } = await request<{ ticket: Ticket }>(`/api/tickets/${ticket.id}`, 'PATCH', body);
      setOverlays(all => ({ ...all, [ticket.id]: settleChange(all[ticket.id], keys, seq, saved) }));
      notify(
        changeMessage(body),
        offerUndo && canUndo(body, previous)
          ? {
              run: () => {
                void changeTicket({ ...ticket, ...saved }, previous, false);
              },
            }
          : null,
        body.status === 'resolved' && !isFinished(ticket.status) ? ticket : null,
      );
      refresh().catch(() => setError('Cambio guardado. La vista se actualizará sola; no lo reenvíes.'));
      return true;
    } catch (failure) {
      setOverlays(all => ({ ...all, [ticket.id]: settleChange(all[ticket.id], keys, seq) }));
      setError(failure instanceof Error ? failure.message : 'No se pudo guardar el cambio. Intenta de nuevo.');
      // If the answer was lost the change may still have been saved: show what the server has.
      refresh().catch(() => undefined);
      return false;
    }
  };
  // Optimistic: the list changes at once and the selection clears; the rows that leave the queue fade out while the
  // server saves. Tickets that fail come back as they were, still selected, with the notice naming them. Resolves
  // true when every ticket was solved (or closed).
  const resolveSelected = async (status: BulkStatus = 'resolved') => {
    const ids = [...visibleSelected];
    if (!ids.length) return true;
    const words = BULK_WORDS[status];
    // Solving one ticket from the bar is the same moment as solving it from the ticket: the talón gets punched.
    const single = status === 'resolved' && ids.length === 1 ? filtered.find(t => t.id === ids[0]) : undefined;
    setError('');
    setQueueOverlay(overlay => beginBulk(overlay, ids, status, queue));
    setSelected([]);
    // The list reloads only after the rows finished leaving, so the exit is never cut by the new list.
    const exit = new Promise(resolve => setTimeout(resolve, ROW_EXIT_WAIT_MS));
    const results = await Promise.allSettled(ids.map(id => request(`/api/tickets/${id}`, 'PATCH', { status })));
    const failed = ids.filter((_, index) => results[index].status === 'rejected');
    if (failed.length) setQueueOverlay(overlay => rollbackBulk(overlay, failed));
    await exit;
    if (failed.length < ids.length)
      refresh().catch(() => {
        if (!failed.length) setError('Cambios guardados. La vista se actualizará sola; no los reenvíes.');
      });
    if (failed.length === 0) {
      notify(ids.length === 1 ? words.one : `${ids.length} ${words.many}`, null, single ?? null);
      return true;
    }
    setError(
      `${words.done} ${ids.length - failed.length} de ${ids.length}. ${words.failed}: ${failed.map(ticketNumber).join(', ')}.`,
    );
    setSelected(failed);
    return false;
  };
  // A reply or note: the conversation shows it while it is sent (TicketView), the desk saves it and says so. It never
  // touches `busy`, so writing, moving around and other saves keep working meanwhile.
  const sendMessage: SendMessage = async (ticketId, body) => {
    setError('');
    try {
      const { message } = await request<{ message: Message }>(`/api/tickets/${ticketId}/messages`, 'POST', body);
      notify(body.kind === 'note' ? 'Nota guardada' : 'Respuesta publicada');
      refresh().catch(() => setError('Cambio guardado. La vista se actualizará sola; no lo reenvíes.'));
      return message;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo enviar. Intenta de nuevo.');
      return null;
    }
  };
  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    setError('');
    try {
      const results = await searchResults.exportAll();
      const rows = [
        [
          'ID',
          'Asunto',
          'Cliente',
          'Correo',
          'Estado',
          'Prioridad',
          'Departamento',
          'Responsable',
          'Creación',
          'Vencimiento',
          'Elemento fallado',
          'Requerimiento',
          'Clasificación',
        ],
        ...results.map(t => [
          t.id,
          t.subject,
          t.requesterName,
          t.requesterEmail,
          statusLabel(t),
          PRIORITY[t.priority],
          t.department,
          t.assignee,
          spreadsheetDateTime(t.createdAt),
          spreadsheetDateTime(t.dueAt),
          t.categorySource ? faultLabel(storedCategory(t)?.fault ?? null) : '',
          t.categorySource ? requirementLabel(storedCategory(t)?.requirement ?? null) : '',
          t.categorySource === 'manual' ? 'Revisada' : t.categorySource === 'bot' ? 'Sugerida' : 'Sin clasificar',
        ]),
      ];
      const url = URL.createObjectURL(new Blob([spreadsheetCsv(rows)], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'tickets.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo exportar.');
    } finally {
      setExporting(false);
    }
  };
  const loadDemo = () => run(() => request('/api/demo', 'POST', {}), 'Ejemplos cargados');
  // «Cerrar sesión» (en Configuración) pregunta antes (SignOutDialog); cierra el
  // menú del teléfono primero, para que el diálogo no quede bajo la trampa de foco del cajón.
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const askSignOut = () => {
    setMobile(false);
    setConfirmingSignOut(true);
  };
  const signOut = async () => {
    setBusy(true);
    setError('');
    try {
      await disconnectPushOnSignOut();
      await request('/api/auth/sign-out', 'POST', {});
      router.replace('/login');
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo cerrar sesión.');
      setBusy(false);
    }
  };
  const openAlert = (id: number) => {
    window.open(workspaceHome(currentWorkspaceId(), id), '_blank', 'noopener,noreferrer');
  };
  if (!loading && data.viewer?.role === 'client')
    return (
      <>
        <BrandStyle {...brand} />
        <ClientPortal
          key={`${data.viewer.id}:${data.viewer.role}`}
          data={data}
          displayName={viewerName}
          email={data.viewer.email}
          onRefresh={refresh}
          connection={connection}
          alerts={alerts}
        />
      </>
    );
  if (!loading && !data.viewer)
    return (
      <main className="staff-denied">
        <ShieldCheck size={35} />
        <h1>Tu acceso a Daybook Ticket</h1>
        <p role="alert">
          {loadError || error || 'Tu cuenta necesita una invitación activa para entrar a este espacio.'}
        </p>
        <div>
          <button className="secondary" onClick={() => window.location.reload()}>
            Reintentar
          </button>
          <button className="primary" disabled={busy} onClick={signOut}>
            Cambiar de cuenta
          </button>
        </div>
      </main>
    );
  return (
    <div className="app-shell" data-brand-style={corporate ? 'corporate' : undefined}>
      {/* Marca por empresa: the workspace's colour and look, when it has them (lib/brand-theme.ts). */}
      <BrandStyle {...brand} />
      {/* «Saltar al contenido», the first stop of the Tab key, before the menu. */}
      <SkipLink />
      {/* El mesón del acceso, quieto, detrás del área de trabajo (app/fondo-meson.css). */}
      {/* In the corporate look the company's own bar replaces the mesón and Daybook's logo. */}
      {corporate ? (
        <CompanyBar name={companyName} logo={logo} showName={brand.showName} workspacesHref={workspacesHref} />
      ) : (
        <CounterBackground />
      )}
      <Sidebar
        corporate={corporate}
        workspacesHref={workspacesHref}
        view={view}
        narrow={narrow}
        open={drawerOpen}
        onClose={closeMenu}
        go={go}
        counts={counts}
        setQueue={setQueue}
        onOpenAvailability={openAvailability}
        isAdmin={isAdmin}
        data={data}
        viewerName={viewerName}
        theme={themePreference.theme}
        themeError={themePreference.error}
        onChooseTheme={theme => void themePreference.choose(theme)}
      />
      {/* El velo detrás del cajón del teléfono: siempre montado, se funde; tocarlo cierra el menú. */}
      {narrow && (
        <div className="db-rail-scrim" data-open={String(drawerOpen)} aria-hidden="true" onClick={closeMenu} />
      )}
      <main className="main" inert={drawerOpen || undefined}>
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="icon-button menu-toggle"
              onClick={() => setMobile(!drawerOpen)}
              aria-label="Abrir menú"
              aria-expanded={drawerOpen}
              aria-controls="daybook-navigation"
            >
              <Menu size={20} />
            </button>
            {ticketId ? (
              // Inside a ticket the trail is «Bandeja › #0008»; «Bandeja» goes back to the list.
              <>
                <button type="button" className="breadcrumb-link" onClick={leaveTicket}>
                  Bandeja
                </button>
                <ChevronRight size={13} aria-hidden="true" />
                <strong aria-current="page">{ticketNumber(ticketId)}</strong>
              </>
            ) : (
              <>
                <span>Espacio de trabajo</span>
                <ChevronRight size={13} aria-hidden="true" />
                <strong>{views[view]}</strong>
              </>
            )}
          </div>
          <div className="top-actions">
            {busy ? 'Guardando cambios…' : error ? 'Revisa el aviso' : ''}
            {/* «En vivo» and the alerts live in the bar, not in a row of their own above every page. */}
            <LiveStatus connection={connection} />
            {data.viewer && <TicketAlerts alerts={alerts} onOpen={openAlert} currentTicketId={ticketId} />}
            <span className="top-separator" />
            <button
              className="icon-button"
              onClick={() => {
                go('inbox');
                searchRef.current?.focus();
              }}
              aria-label="Buscar tickets"
            >
              <Search size={18} />
            </button>
            {/* From 1024 px Bita lives here, next to search, so it never covers a button of the page. */}
            {bita && (
              <button
                ref={bitaButton}
                type="button"
                className="bita-topbar"
                aria-expanded={bitaOpen}
                aria-keyshortcuts="Control+J Meta+J"
                onClick={() => setBitaOpen(open => !open)}
              >
                <BitaAvatar size={24} />
                {/* The name is the visible word with a hidden lead-in: «Abrir el chat con Bita». */}
                <span className="sr-only">Abrir el chat con </span>
                <span>Bita</span>
                <BitaShortcut />
              </button>
            )}
            <Avatar name={viewerName} small />
          </div>
        </header>
        <div className="content" id={CONTENT_ID} tabIndex={-1}>
          <PortalNotices />
          {/* La vista nueva entra con el fundido común (db-view-enter); la key es la vista, no los datos. */}
          <div className="db-view-enter" key={ticketId ? `ticket:${ticketId}` : view}>
            {loading ? (
              <div className="loading" role="status">
                <TicketDispenser printing />
                <p>Preparando tu espacio…</p>
              </div>
            ) : ticketId && !current ? (
              <div className="panel ticket-search-feedback" role={conversation.error ? 'alert' : undefined}>
                {conversation.error || <SkeletonList label="Cargando conversación…" rows={3} lines={2} />}
                <button className="text-button" onClick={leaveTicket}>
                  Volver a la bandeja
                </button>
              </div>
            ) : current ? (
              <TicketView
                data={data}
                current={current}
                conversation={conversation}
                busy={busy}
                isAdmin={isAdmin}
                now={now}
                accessKey={accessKey}
                sendMessage={sendMessage}
                email={email}
                clientMembers={clientMembers}
                replyTarget={replyTarget}
                setReplyTarget={setReplyTarget}
                run={run}
                refresh={refresh}
                change={changeTicket}
                savingField={savingField}
                onAssigned={ticket =>
                  setOverlays(all => ({ ...all, [ticket.id]: adoptConfirmed(all[ticket.id], ticket) }))
                }
                onBack={leaveTicket}
                onAskBita={bita ? askBita : undefined}
              />
            ) : view === 'account' || view === 'security' ? (
              <AccountView
                data={data}
                viewerName={viewerName}
                isAdmin={isAdmin}
                theme={themePreference.theme}
                themeError={themePreference.error}
                onChooseTheme={theme => void themePreference.choose(theme)}
                onSignOut={askSignOut}
                go={go}
                focusAvailability={availabilityFocus}
                onAvailabilityFocused={consumeAvailabilityFocus}
              />
            ) : view === 'inbox' || view === 'overview' ? (
              <InboxView
                view={view}
                data={data}
                busy={busy}
                isAdmin={isAdmin}
                now={now}
                counts={counts}
                search={search}
                setSearch={setSearch}
                teamFilters={teamFilters}
                updateTeamFilters={updateTeamFilters}
                queue={queue}
                priority={priority}
                department={department}
                setQueue={setQueue}
                setPriority={setPriority}
                setDepartment={setDepartment}
                showFilters={showFilters}
                setShowFilters={setShowFilters}
                setSelected={setSelected}
                visibleSelected={visibleSelected}
                filtered={filtered}
                leaving={leavingIds}
                searchResults={searchResults}
                searchRef={searchRef}
                staffMembers={staffMembers}
                exportCsv={exportCsv}
                exporting={exporting}
                resolveSelected={resolveSelected}
                loadDemo={loadDemo}
                setCreate={setCreate}
                openTicket={openTicket}
                go={go}
                refresh={refresh}
              />
            ) : (
              <SectionView
                view={view}
                section={location.section}
                data={data}
                isAdmin={isAdmin}
                accessKey={accessKey}
                feedKey={feedKey}
                busy={busy}
                companyParam={searchParams.get('company')}
                run={run}
                refresh={refresh}
                go={go}
                setQueue={setQueue}
                setSearch={setSearch}
              />
            )}
          </div>
          <footer className="page-footer">
            <span>
              {data.settings.brandName}
              {data.settings.tagline && (
                <>
                  {' '}
                  <i /> {data.settings.tagline}
                </>
              )}
            </span>
            <WorkspaceFooterName data={data} />
            {corporate && brand.credit && <span>{DAYBOOK_CREDIT}</span>}
          </footer>
        </div>
      </main>
      {/* Bita's panel (and, below 1024 px, its round button) float over the page, outside `main` so the open menu's
          scrim covers them on a phone. From 1024 px the button is in the topbar. */}
      {bita && (
        <Bita
          name={viewerName}
          screen={{
            view,
            ticketId,
            company: data.companies.find(company => company.id === searchParams.get('company'))?.name ?? null,
          }}
          open={bitaOpen}
          onOpenChange={setBitaOpen}
          topbarButton={bitaButton}
          request={bitaRequest}
          onOpenTicket={id => navigateDesk({ ticketId: id })}
          onOpenKnowledge={() => go('knowledge')}
          onTicketChanged={() => void refresh().catch(() => undefined)}
        />
      )}
      {create && (
        <Modal error={error} title="Nuevo ticket" onClose={() => setCreate(false)} wide>
          <TicketForm
            knowledgeEnabled={Boolean(data.evolution?.features.knowledge)}
            organizationEnabled={Boolean(data.evolution?.features.organization)}
            viewer={data.viewer!}
            settings={data.settings}
            members={data.members}
            busy={busy}
            onCancel={() => setCreate(false)}
            onSubmit={async body => {
              let createdId: number | null = null;
              const ok = await run(async () => {
                const result = await request<{ ticket: Ticket }>('/api/tickets', 'POST', body);
                createdId = result.ticket.id;
              }, 'Ticket creado');
              if (ok && createdId !== null) {
                setCreate(false);
                navigateDesk({ ticketId: createdId });
              }
              return ok;
            }}
          />
        </Modal>
      )}

      {/* The notice after an action (Phase 5 of the Daybook standard): bottom
          centre of the content in all three apps. A success leaves on its own;
          an error stays until it is closed or the next action clears it. Both
          live inside regions that are always mounted, so screen readers announce
          what changes inside them. While an error is up, it is the only notice. */}
      <div className="toast-region" role="alert" aria-atomic="true">
        {error && (
          <div className="toast error">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>{error}</span>
            <button type="button" className="toast-close" onClick={() => setError('')} aria-label="Cerrar aviso">
              <X size={16} />
            </button>
          </div>
        )}
      </div>
      {confirmingSignOut && (
        <SignOutDialog
          onClose={() => setConfirmingSignOut(false)}
          onConfirm={() => {
            setConfirmingSignOut(false);
            void signOut();
          }}
        />
      )}
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
        {toast && !error && (
          <ToastFrame moment={solvedMoment} leaving={toastLeaving}>
            <CheckCircle2 size={18} aria-hidden="true" />
            {toast}
            {undoAction && (
              <button
                type="button"
                className="toast-undo"
                onClick={() => {
                  const action = undoAction;
                  setUndoAction(null);
                  setToast('');
                  action.run();
                }}
              >
                Deshacer
              </button>
            )}
          </ToastFrame>
        )}
      </div>
      {busy && (
        <div className="saving" role="status">
          <LoaderCircle size={14} className="spin" />
          Guardando…
        </div>
      )}
    </div>
  );
}
