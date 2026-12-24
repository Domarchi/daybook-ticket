'use client';
import { PortalNotices } from './portal-notices';
import { formatDateTime } from '@/lib/date-format';
import { readDaybookJson } from '@/lib/browser-json';
import {
  CLIENT_STATUS_FILTERS,
  STATUS_VIEW_CLASS,
  clientStatusLabel,
  isFinished,
  solvedCount,
  statusView,
} from '@/lib/ticket-status';
import { ticketNumber as number } from '@/lib/ticket-number';
import { PunchedTicket, TicketStub } from './talon';
import { domainResponseValidator } from '@/lib/domain-response';
import { WorkspaceSwitcher } from './workspace-navigation';
import { currentWorkspaceId } from '@/lib/workspace-client';
import { workspaceHome, workspaceIdFromPath } from '@/lib/workspace-model';
import { KnowledgePanel, KnowledgeSuggestions } from './knowledge';
import {
  RequestOrganizationFields,
  TicketOrganizationPanel,
  SavedViewPicker,
  type OrganizationRequestValue,
} from './work-organization';
import { daybookFetch, UNCERTAIN_SEND_MESSAGE } from '@/lib/browser-request';
import { MessageEditor } from './message-content';
import { TicketChat } from './ticket-chat';
import { TicketSatisfactionPanel } from './satisfaction';
import { EmailInboundPanel } from './email-inbound';
import { PublicTicketProgress } from './public-ticket-progress';
import { leaveTicket, navigateDesk, parseTicketId } from '@/lib/desk-url';
import { portalSummary } from '@/lib/portal-summary';
import { ConfirmEquipmentCard, OwnEquipmentStrip, useOwnEquipmentState } from './own-equipment';
import { OwnProfileAttributes } from './own-profile-attributes';
import { ConfirmContactPhoneCard } from './own-contact-phone';
import { contactPhoneNeedsConfirmation } from '@/lib/contact-phone';
import {
  ClientRequirementsList,
  ClientRequirementTracking,
  requirementStageLabel,
  useOwnFulfillments,
} from './client-requirements';
import { REQUIREMENTS } from '@/lib/ticket-category-model';
import { equipmentLabel } from '@/lib/client-equipment-model';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Headphones,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Ticket as TicketIcon,
  X,
} from 'lucide-react';
import type { Message, Ticket, TicketPriority, Workspace } from '../lib/types';
import Brand, { extraWorkspaceName } from './brand';
import { CompanyIdentity, companyLogo, DAYBOOK_CREDIT } from './company-bar';
import { normalizeBrand } from '@/lib/brand-theme';
import { SecurityCenter } from './security-center';
import { ThemeControl } from './evolution-controls';
import { LiveStatus } from './live-status';
import type { ConnectionStatus } from '@/hooks/use-workspace';
import type { AlertControls } from '@/hooks/use-ticket-alerts';
import { TicketAlerts } from './ticket-alerts';
import { CONTENT_ID, SkipLink } from './skip-link';
import { disconnectPushOnSignOut } from '@/lib/push-client';
import { useDraftQuote } from '@/hooks/use-draft-quote';
import { useTicketDraft } from '@/hooks/use-ticket-draft';
import { ticketDraftKey } from '@/lib/ticket-drafts';
import { getDraftOperations } from '@/lib/draft-operations';
import {
  readNewTicketDraft,
  writeNewTicketDraft,
  clearNewTicketDraft,
  readNewTicketOrganization,
  writeNewTicketOrganization,
} from '@/lib/new-ticket-draft';
import { useDraftAttachments } from '@/hooks/use-draft-attachments';
import { AttachmentComposer } from './attachments';
import './client-portal.css';
import { useTicketSearch, useTicketConversation, type TicketFilters } from '@/hooks/use-ticket-search';
import { TicketPagination } from './ticket-pagination';
import { EmptyState, SkeletonList } from './estados';
import { SignOutDialog } from './desk-parts/shared';
import { useCascada, usePrimeraVista } from '@/hooks/use-movimiento';

const PRIORITY: Record<TicketPriority, string> = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const date = (value: string) => formatDateTime(value, 'compact');

/**
 * El talón perforado de un ticket terminado, antes de «¿Cómo fue la atención?». La primera vez que el cliente lo ve
 * en este navegador, la perforadora baja y deja el rombo; las siguientes, está quieto en su pose final. Se monta con
 * `key` por ticket.
 */
function PortalTalon({ ticket, memberId }: { ticket: Ticket; memberId: string }) {
  const play = usePrimeraVista(`${memberId}.${ticket.id}`);
  return (
    <PunchedTicket
      id={ticket.id}
      subject={ticket.subject}
      meta={`${ticket.department} · ${date(ticket.updatedAt)}`}
      after={clientStatusLabel(ticket)}
      play={play}
    />
  );
}

async function post<T = unknown>(path: string, body: unknown): Promise<T> {
  const response = await daybookFetch(
    path,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    UNCERTAIN_SEND_MESSAGE,
  );
  return readDaybookJson(response, { mutation: true, validate: domainResponseValidator<T>(path, 'POST') });
}

function Badge({ ticket }: { ticket: Pick<Ticket, 'status' | 'assigneeMemberId'> }) {
  return (
    <span className={`status ${STATUS_VIEW_CLASS[statusView(ticket)]}`}>
      <span />
      {clientStatusLabel(ticket)}
    </span>
  );
}

export default function ClientPortal({
  data,
  displayName,
  email,
  onRefresh,
  connection,
  alerts,
}: {
  data: Workspace;
  displayName: string;
  email: string;
  onRefresh: () => Promise<Workspace>;
  connection: ConnectionStatus;
  alerts: AlertControls;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [section, setSection] = useState<'tickets' | 'help' | 'security'>('tickets');
  // The open ticket lives in the address, as on the staff desk: Back returns to the list, a reload keeps the
  // ticket open and its link can be shared (lib/desk-url.ts).
  const selectedId = parseTicketId(searchParams.get('ticket'));
  const setSelectedId = (id: number | null) => {
    if (id === selectedId) return;
    if (id) navigateDesk({ ticketId: id });
    else if (selectedId) leaveTicket();
  };
  const [creating, setCreating] = useState(false);
  const ownEquipmentState = useOwnEquipmentState(data.viewer!.id),
    ownEquipment = ownEquipmentState.items;
  // The equipment a new ticket is about. Untouched, it follows the only piece the client has (if just one).
  const [assetChoice, setAssetChoice] = useState<string | null>(null);
  // What kind of request a new ticket is: a fault or question (''), or a requirement to follow (F6-B3).
  const [requestKind, setRequestKind] = useState('');
  const assetId = assetChoice ?? (ownEquipment.length === 1 ? ownEquipment[0].id : '');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // What a new ticket still lacks, said under the field when «Crear ticket» is pressed (not a dead button).
  const [missing, setMissing] = useState<{ subject?: string; body?: string }>({});
  const createScope = `${data.viewer!.id}:client:new-ticket`;
  const [draft, setDraft] = useState(() => {
    const saved = readNewTicketDraft(createScope);
    return {
      subject: saved.subject || '',
      body: saved.body || '',
      department: saved.department || data.settings.departments[0] || '',
    };
  });
  const updateDraft = (next: typeof draft) => {
    setDraft(next);
    writeNewTicketDraft(createScope, next);
    if (missing.subject && next.subject.trim()) setMissing(current => ({ ...current, subject: undefined }));
    if (missing.body && next.body.trim()) setMissing(current => ({ ...current, body: undefined }));
  };
  const operation = useRef(false);
  const [organizationRequest, setOrganizationRequest] = useState<OrganizationRequestValue>(() =>
    readNewTicketOrganization(createScope),
  );
  const changeOrganizationRequest = (value: OrganizationRequestValue) => {
    setOrganizationRequest(value);
    writeNewTicketOrganization(createScope, value);
  };
  const createAttachments = useDraftAttachments(createScope, 'request');
  const isCompanyManager = data.viewer?.companyAccess === 'manager' && Boolean(data.viewer.customerCompanyId);
  const brand = normalizeBrand(data.settings.brand),
    corporate = brand.style === 'corporate',
    // From the address, the same on the server and in the browser, so hydration matches.
    workspaceId = workspaceIdFromPath(usePathname() ?? '/');
  const companyName = data.companies?.find(company => company.id === data.viewer?.customerCompanyId)?.name;
  // F1: a client receives only their own area ({ id, name }, lib/member-areas.ts).
  const ownAreaName = data.areas?.find(area => area.id === data.viewer?.areaId)?.name ?? null;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const feedKey = data.alertsPage?.snapshotAt;
  const accessKey = `${data.viewer?.id}:${data.viewer?.role}:${data.viewer?.customerCompanyId}:${data.viewer?.companyAccess}`;
  const [replyTarget, setReplyTarget] = useState<{ memberId: string; ticketId: number; message: Message } | null>(null);
  const conversation = useTicketConversation(data.viewer?.id, accessKey, selectedId, feedKey);
  const current = conversation.ticket;
  // The help centre is the knowledge base: while that feature is paused the tab would lead to an empty page.
  const helpAvailable = Boolean(data.evolution?.features.knowledge);
  const shown = section === 'help' && !helpAvailable ? 'tickets' : section;
  const searchResults = useTicketSearch(
    data.viewer?.id,
    {
      q: search,
      queue: filter as TicketFilters['queue'],
      priority: 'all',
      department: 'all',
      category: 'all',
      company: 'all',
      agent: 'all',
    },
    feedKey,
    shown === 'tickets' && !creating && selectedId === null,
  );
  const visibleTickets = searchResults.items;
  // La lista de la primera carga entra en cascada (@daybook/design 0.11), una vez; al buscar o filtrar, no.
  const cascade = useCascada(
    visibleTickets,
    searchResults.loading,
    shown === 'tickets' && !creating && selectedId === null,
  );
  const counts = data.ticketCounts ?? { all: data.tickets.length, active: 0, resolved: 0, closed: 0 };
  const openCount = counts.active;
  const requirements = useOwnFulfillments(data.viewer!.id, `${accessKey}:${counts.all}:${feedKey ?? ''}`);
  const requirementByTicket = useMemo(
    () => new Map((requirements ?? []).map(item => [item.ticketId, item])),
    [requirements],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    headingRef.current?.focus();
  }, [selectedId, creating, section]);

  const navigate = (next: 'tickets' | 'help' | 'security') => {
    if (busy) return;
    setSection(next);
    setSelectedId(null);
    setCreating(false);
    setSearch('');
    setError('');
  };

  const openTicket = (ticket: Ticket) => {
    if (busy) return;
    setSelectedId(ticket.id);
    setCreating(false);
    setError('');
  };

  const refresh = async () => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      await onRefresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo actualizar la vista.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const createTicket = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (operation.current || !createAttachments.canSubmit) return;
    const lacking = {
      subject: draft.subject.trim() ? undefined : 'Escribe el asunto',
      body: draft.body.trim() ? undefined : 'Escribe la descripción',
    };
    if (lacking.subject || lacking.body) {
      setMissing(lacking);
      // Focus goes to the first field that lacks text: on a phone the message sits above the button just pressed.
      document.getElementById(lacking.subject ? 'new-ticket-subject' : 'new-ticket-description')?.focus();
      return;
    }
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      const payload = {
        ...draft,
        ...createAttachments.payload(),
        bodyFormat: 'markdown' as const,
        ...(organizationRequest.requestTypeId || Object.keys(organizationRequest.fieldValues || {}).length
          ? organizationRequest
          : {}),
        ...(assetId && ownEquipment.some(item => item.id === assetId) ? { assetId } : {}),
        ...(requestKind ? { requirement: requestKind } : {}),
      };
      const operations = getDraftOperations();
      const result = await post<{ ticket: Ticket }>('/api/tickets', {
        ...payload,
        operationId: operations.forPayload(createScope, payload),
      });
      createAttachments.complete();
      clearNewTicketDraft(createScope);
      operations.clear(createScope);
      setOrganizationRequest({});
      setAssetChoice(null);
      setRequestKind('');
      setDraft({ subject: '', body: '', department: data.settings.departments[0] || '' });
      setCreating(false);
      setSection('tickets');
      setSelectedId(result.ticket.id);
      setNotice(`Ticket ${number(result.ticket.id)} creado`);
      try {
        await onRefresh();
      } catch {
        setError('Ticket guardado. La vista se actualizará sola; no lo crees otra vez.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo crear el ticket.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const sendReply = async (payload: ClientMessageSubmission): Promise<boolean> => {
    if (!current || !payload.body.trim() || operation.current) return false;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      await post(`/api/tickets/${current.id}/messages`, { ...payload, kind: 'reply' });
      setNotice('Respuesta enviada');
      try {
        await onRefresh();
      } catch {
        setError('Respuesta guardada. La vista se actualizará sola; no la reenvíes.');
      }
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo enviar la respuesta.');
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const newTicket = () => {
    if (!busy) {
      setCreating(true);
      setSelectedId(null);
      setError('');
      setMissing({});
    }
  };
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const signOut = async () => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      await disconnectPushOnSignOut();
      await post('/api/auth/sign-out', {});
      router.replace('/login');
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo cerrar sesión.');
      operation.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="client-shell" data-brand-style={corporate ? 'corporate' : undefined}>
      <SkipLink />
      <header className="client-header">
        <button className="client-brand" onClick={() => navigate('tickets')}>
          {/* Marca por empresa: in the corporate look the client sees the company, not Daybook. */}
          {corporate ? (
            <CompanyIdentity
              name={data.workspaceName || data.settings.brandName}
              logo={companyLogo(brand, workspaceId)}
              showName={brand.showName}
            />
          ) : (
            <Brand dark />
          )}
        </button>
        <nav aria-label="Portal de clientes">
          <button
            className={shown === 'tickets' ? 'is-active' : ''}
            onClick={() => navigate('tickets')}
            disabled={busy}
          >
            <TicketIcon size={17} />
            {isCompanyManager ? 'Tickets de mi empresa' : 'Mis tickets'}
          </button>
          {helpAvailable && (
            <button className={shown === 'help' ? 'is-active' : ''} onClick={() => navigate('help')} disabled={busy}>
              <BookOpen size={17} />
              Centro de ayuda
            </button>
          )}
          <button
            className={shown === 'security' ? 'is-active' : ''}
            onClick={() => navigate('security')}
            disabled={busy}
          >
            <ShieldCheck size={17} />
            Seguridad
          </button>
        </nav>
        <div className="client-account">
          {/* «En vivo» and the alerts sit in the header, as on the team's desk, instead of a row above the page. */}
          <LiveStatus connection={connection} />
          <TicketAlerts
            alerts={alerts}
            currentTicketId={shown === 'tickets' && !creating ? selectedId : null}
            onOpen={id => {
              window.open(workspaceHome(currentWorkspaceId(), id), '_blank', 'noopener,noreferrer');
            }}
          />
          <button
            type="button"
            className="profile-security"
            onClick={() => navigate('security')}
            disabled={busy}
            title="Gestionar seguridad de mi cuenta"
          >
            {displayName}
            <small>{email}</small>
          </button>
          <button
            disabled={busy}
            onClick={() => setConfirmingSignOut(true)}
            aria-label="Cerrar sesión"
            title="Cerrar sesión"
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      {confirmingSignOut && (
        <SignOutDialog
          onClose={() => setConfirmingSignOut(false)}
          onConfirm={() => {
            setConfirmingSignOut(false);
            void signOut();
          }}
        />
      )}

      <main className="client-main" id={CONTENT_ID} tabIndex={-1}>
        <WorkspaceSwitcher />
        <PortalNotices />

        {shown === 'security' ? (
          <>
            <div className="client-heading">
              <div>
                <h1 ref={headingRef} tabIndex={-1}>
                  Seguridad de mi cuenta
                </h1>
                {/* F1 (m-6): her own job title and area, never the category. */}
                <OwnProfileAttributes jobTitle={data.viewer?.jobTitle ?? null} areaName={ownAreaName} />
              </div>
            </div>
            {/* The theme is a preference of the account: it lives here, not above every page. */}
            <div className="client-theme-setting">
              <span>Apariencia</span>
              <ThemeControl
                key={data.viewer!.id}
                memberId={data.viewer!.id}
                preferred={data.preferences?.theme || 'system'}
              />
            </div>
            <SecurityCenter
              key={`security:${data.viewer!.id}`}
              memberId={data.viewer!.id}
              returnTo={workspaceHome(currentWorkspaceId())}
            />
          </>
        ) : creating ? (
          <>
            <button
              className="client-back"
              onClick={() => {
                setCreating(false);
                setError('');
              }}
              disabled={busy}
            >
              <ArrowLeft size={16} />
              Volver
            </button>
            <div className="client-heading">
              <div>
                <h1 ref={headingRef} tabIndex={-1}>
                  Nuevo ticket
                </h1>
              </div>
              <span className="client-heading-icon">
                <MessageSquare size={27} />
              </span>
            </div>
            <form className="client-new-ticket" onSubmit={createTicket} noValidate>
              <div className="client-identity">
                <ShieldCheck size={19} />
                <p>
                  Solicitud de <strong>{displayName}</strong>
                  <span>{email}</span>
                </p>
              </div>
              <fieldset disabled={busy}>
                <div className="client-field">
                  <label>
                    Asunto
                    <input
                      id="new-ticket-subject"
                      required
                      maxLength={160}
                      value={draft.subject}
                      onChange={event => updateDraft({ ...draft, subject: event.target.value })}
                      placeholder="Describe brevemente lo que necesitas"
                      aria-invalid={Boolean(missing.subject)}
                      aria-describedby={missing.subject ? 'new-ticket-subject-error' : undefined}
                      autoFocus
                    />
                  </label>
                  {missing.subject && (
                    <small id="new-ticket-subject-error" className="client-field-error" role="alert">
                      {missing.subject}
                    </small>
                  )}
                </div>
                <div className="client-fields">
                  <label>
                    Departamento
                    <select
                      value={draft.department}
                      onChange={event => updateDraft({ ...draft, department: event.target.value })}
                    >
                      {data.settings.departments.map(department => (
                        <option key={department}>{department}</option>
                      ))}
                    </select>
                  </label>
                  {/* La prioridad la pone el equipo: el cliente no la elige (el servidor también la ignora). */}
                  <label>
                    Tipo de solicitud
                    <select value={requestKind} onChange={event => setRequestKind(event.target.value)}>
                      <option value="">Una falla o consulta</option>
                      {REQUIREMENTS.map(item => (
                        <option key={item.id} value={item.id}>
                          Un pedido: {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {ownEquipment.length > 0 && (
                  <label>
                    ¿Sobre qué equipo?
                    <select value={assetId} onChange={event => setAssetChoice(event.target.value)}>
                      <option value="">No es sobre un equipo</option>
                      {ownEquipment.map(item => (
                        <option key={item.id} value={item.id}>
                          {equipmentLabel(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="client-description">
                  <label htmlFor="new-ticket-description">Descripción</label>
                  <MessageEditor
                    id="new-ticket-description"
                    label="Descripción"
                    value={draft.body}
                    onChange={value => updateDraft({ ...draft, body: value })}
                    disabled={busy}
                    rows={7}
                    placeholder="Qué pasa, desde cuándo y qué necesitas."
                    errorId={missing.body ? 'new-ticket-description-error' : undefined}
                  />
                  {missing.body && (
                    <small id="new-ticket-description-error" className="client-field-error" role="alert">
                      {missing.body}
                    </small>
                  )}
                </div>
              </fieldset>
              {data.evolution?.features.knowledge && (
                <KnowledgeSuggestions
                  key={`${accessKey}:suggestions`}
                  memberId={data.viewer!.id}
                  query={draft.subject}
                />
              )}
              {data.evolution?.features.organization && (
                <RequestOrganizationFields
                  key={accessKey}
                  memberId={data.viewer!.id}
                  companyId={data.viewer!.customerCompanyId}
                  value={organizationRequest}
                  onChange={changeOrganizationRequest}
                  disabled={busy}
                />
              )}
              <AttachmentComposer controls={createAttachments} disabled={busy} />
              <div className="client-form-footer">
                <span>Podrás consultar las respuestas en Mis tickets.</span>
                <button className="primary" disabled={busy || !createAttachments.canSubmit}>
                  {busy ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}Crear ticket
                </button>
              </div>
            </form>
          </>
        ) : selectedId && !current ? (
          <div className="client-feedback" role={conversation.error ? 'alert' : undefined}>
            {conversation.error ? (
              <p>{conversation.error}</p>
            ) : (
              <SkeletonList label="Cargando conversación…" rows={3} lines={2} />
            )}
            <button className="secondary" onClick={() => navigate('tickets')}>
              Mis tickets
            </button>
          </div>
        ) : current ? (
          <>
            <div className="client-detail-actions">
              <button className="client-back" onClick={() => navigate('tickets')} disabled={busy}>
                <ArrowLeft size={16} />
                {isCompanyManager ? 'Tickets de mi empresa' : 'Mis tickets'}
              </button>
              <button className="secondary" onClick={refresh} disabled={busy}>
                <RefreshCw size={15} className={busy ? 'spin' : ''} />
                Actualizar
              </button>
            </div>
            <div className="client-heading detail">
              <div>
                <div className="client-ticket-meta">
                  <span>{number(current.id)}</span>
                  <Badge ticket={current} />
                </div>
                <h1 ref={headingRef} tabIndex={-1}>
                  {current.subject}
                </h1>
                <p>
                  {current.department} · Creado el {date(current.createdAt)}
                  {isCompanyManager && ` · Solicitado por ${current.requesterName}`}
                </p>
              </div>
            </div>
            <ClientRequirementTracking
              key={`tracking:${data.viewer!.id}:${current.id}`}
              memberId={data.viewer!.id}
              ticketId={current.id}
              refreshKey={current.version}
            />
            <PublicTicketProgress
              key={`progress:${data.viewer!.id}:${current.id}`}
              ticketId={current.id}
              memberId={data.viewer!.id}
              version={current.version}
            />
            <div className="client-detail-grid">
              <section className="client-conversation ticket-chat-panel" aria-label="Conversación del ticket">
                <TicketChat
                  key={`chat:${accessKey}:${current.id}`}
                  ticketId={current.id}
                  collaboration={Boolean(data.evolution?.features.collaboration)}
                  onReplyTo={message => setReplyTarget({ memberId: data.viewer!.id, ticketId: current.id, message })}
                  messages={conversation.messages}
                  viewerId={data.viewer!.id}
                  staff={false}
                  hasOlder={conversation.hasOlder}
                  loadingOlder={conversation.loadingOlder}
                  onLoadOlder={conversation.loadOlder}
                  loading={conversation.loading}
                  error={conversation.error}
                  title="Tu conversación"
                >
                  {data.viewer && (
                    <ClientComposer
                      key={ticketDraftKey({ memberId: data.viewer.id, role: 'client', ticketId: current.id })}
                      memberId={data.viewer.id}
                      ticketId={current.id}
                      busy={busy}
                      replyTarget={
                        replyTarget?.memberId === data.viewer.id && replyTarget.ticketId === current.id
                          ? replyTarget.message
                          : null
                      }
                      onClearReply={() => setReplyTarget(null)}
                      onSend={sendReply}
                    />
                  )}
                </TicketChat>
                {data.evolution?.features.organization && (
                  <TicketOrganizationPanel
                    key={`org:${accessKey}:${current.id}`}
                    ticketId={current.id}
                    memberId={data.viewer!.id}
                    staff={false}
                    members={[]}
                    refreshKey={current.version}
                  />
                )}
                {isFinished(current.status) && data.viewer && (
                  <div className="client-talon">
                    <PortalTalon key={current.id} ticket={current} memberId={data.viewer.id} />
                  </div>
                )}
                <TicketSatisfactionPanel
                  key={`satisfaction:${data.viewer!.id}:${current.id}`}
                  ticketId={current.id}
                  memberId={data.viewer!.id}
                  version={current.version}
                  status={current.status}
                />
              </section>
              <aside className="client-ticket-summary">
                <Headphones size={25} />
                <h2>Datos del ticket</h2>
                <dl>
                  <div>
                    <dt>Estado</dt>
                    <dd>
                      <Badge ticket={current} />
                    </dd>
                  </div>
                  <div>
                    <dt>Prioridad</dt>
                    <dd>{PRIORITY[current.priority]}</dd>
                  </div>
                  <div>
                    <dt>Última actividad</dt>
                    <dd>{date(current.updatedAt)}</dd>
                  </div>
                </dl>
                <div className="client-private-note">
                  <ShieldCheck size={16} />
                  <span>
                    {isCompanyManager
                      ? 'Visible para los contactos autorizados de tu empresa y el equipo de Daybook.'
                      : 'Visible para ti, el equipo de Daybook y los contactos autorizados de tu empresa, si corresponde.'}
                  </span>
                </div>
              </aside>
            </div>
          </>
        ) : shown === 'help' ? (
          <>
            <div className="client-heading">
              <div>
                <h1 ref={headingRef} tabIndex={-1}>
                  Centro de ayuda
                </h1>
              </div>
            </div>
            {data.evolution?.features.knowledge ? (
              <KnowledgePanel key={`${accessKey}:help`} memberId={data.viewer!.id} />
            ) : (
              <p className="info-note">Las guías no están disponibles por ahora.</p>
            )}
            <div className="client-help-cta">
              <p>¿Necesitas más ayuda?</p>
              <button className="primary" type="button" disabled={busy} onClick={newTicket}>
                <Plus size={16} />
                Crear ticket
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="client-heading">
              <div>
                <h1 ref={headingRef} tabIndex={-1}>
                  Hola, {displayName.split(' ')[0]}.
                </h1>
                {/* One line instead of three cards, counted as the app does: requirements apart from tickets. */}
                <p className="client-summary">{portalSummary(openCount, solvedCount(counts), requirements)}</p>
                {isCompanyManager && <p>Ves tus tickets y los de {companyName || 'tu empresa'}.</p>}
              </div>
              <button className="primary" onClick={newTicket} disabled={busy}>
                <Plus size={17} />
                Nuevo ticket
              </button>
            </div>
            <ConfirmContactPhoneCard
              memberId={data.viewer!.id}
              phone={data.viewer!.phone ?? null}
              needed={contactPhoneNeedsConfirmation(data.viewer!)}
              onSaved={onRefresh}
            />
            <ConfirmEquipmentCard
              memberId={data.viewer!.id}
              items={ownEquipment}
              loaded={ownEquipmentState.loaded}
              hasCompany={Boolean(data.viewer!.customerCompanyId)}
              onSaved={ownEquipmentState.reload}
              onNewTicket={newTicket}
            />
            {data.evolution?.features.organization && (
              <SavedViewPicker
                key={accessKey}
                memberId={data.viewer!.id}
                filters={{
                  q: search,
                  queue: filter as TicketFilters['queue'],
                  priority: 'all',
                  department: 'all',
                  category: 'all',
                  company: 'all',
                  agent: 'all',
                }}
                onApply={value => {
                  setSearch(value.q || '');
                  setFilter(value.queue || 'all');
                }}
              />
            )}
            <section
              className="client-ticket-list"
              aria-label={isCompanyManager ? 'Tickets de mi empresa' : 'Mis tickets'}
            >
              <div className="client-list-toolbar">
                <h2>
                  {isCompanyManager ? 'Tickets de mi empresa' : 'Mis tickets'} <span>{counts.all}</span>
                </h2>
                <button className="secondary" disabled={busy} onClick={refresh}>
                  <RefreshCw size={15} className={busy ? 'spin' : ''} />
                  Actualizar
                </button>
              </div>
              <div className="client-list-filters">
                <label className="search-box">
                  <Search size={17} />
                  <input
                    aria-label={isCompanyManager ? 'Buscar tickets de mi empresa' : 'Buscar mis tickets'}
                    placeholder="Busca en tickets y conversaciones…"
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                  />
                </label>
                <select
                  aria-label="Filtrar tickets por estado"
                  value={filter}
                  onChange={event => setFilter(event.target.value)}
                >
                  <option value="all">Todos los estados</option>
                  {CLIENT_STATUS_FILTERS.map(option => (
                    <option key={option.queue} value={option.queue}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              {searchResults.error ? (
                <p className="ticket-search-feedback" role="alert">
                  {searchResults.error}
                </p>
              ) : searchResults.loading && visibleTickets.length === 0 ? (
                <SkeletonList label="Buscando tickets y conversaciones…" rows={3} lines={1} />
              ) : visibleTickets.length === 0 ? (
                <EmptyState
                  icon={<TicketIcon size={22} />}
                  title={counts.all ? 'No hay tickets con esos filtros' : 'Aún no tienes tickets'}
                  text={counts.all ? 'Prueba otra búsqueda o elige un estado diferente.' : undefined}
                  action={
                    counts.all === 0 && (
                      <button className="primary" disabled={busy} onClick={newTicket}>
                        <Plus size={16} />
                        Crear mi primer ticket
                      </button>
                    )
                  }
                />
              ) : (
                <div>
                  {visibleTickets.map(ticket => (
                    <button
                      className={cascade.has(ticket.id) ? 'client-ticket-row db-row-in' : 'client-ticket-row'}
                      style={
                        cascade.has(ticket.id) ? ({ '--db-i': cascade.get(ticket.id) } as CSSProperties) : undefined
                      }
                      key={ticket.id}
                      onClick={() => openTicket(ticket)}
                      disabled={busy}
                    >
                      <TicketStub id={ticket.id} punched={isFinished(ticket.status)} />
                      <span className="client-row-main">
                        <strong>{ticket.subject}</strong>
                        <small>
                          {isCompanyManager && `${ticket.requesterName} · `}
                          {ticket.department} · <Clock3 size={12} />
                          {date(ticket.updatedAt)}
                        </small>
                      </span>
                      {requirementByTicket.get(ticket.id) ? (
                        // A followed requirement says its stage, the same words as «Mis requerimientos».
                        <span className="client-requirement-stage">
                          {requirementStageLabel(requirementByTicket.get(ticket.id)!)}
                        </span>
                      ) : (
                        <Badge ticket={ticket} />
                      )}
                      <ChevronRight size={18} />
                    </button>
                  ))}
                </div>
              )}
              <TicketPagination
                index={searchResults.index}
                shown={visibleTickets.length}
                total={searchResults.total}
                nextCursor={searchResults.nextCursor}
                previous={searchResults.previous}
                next={searchResults.next}
                loading={searchResults.loading}
              />
            </section>
            {/* Below the list: what was asked for and the person's equipment, each said once. */}
            <ClientRequirementsList
              items={requirements}
              onOpen={ticketId => {
                if (busy) return;
                setSelectedId(ticketId);
                setCreating(false);
                setError('');
              }}
            />
            <OwnEquipmentStrip items={ownEquipment} />
            <EmailInboundPanel key={`inbound:${data.viewer!.id}`} memberId={data.viewer!.id} />
            {helpAvailable && (
              <button className="client-resource-link" onClick={() => navigate('help')}>
                <BookOpen size={19} />
                <span>Ir al centro de ayuda</span>
                <ArrowRight size={17} />
              </button>
            )}
          </>
        )}
        <footer className="client-footer">
          <span>{[data.settings.brandName, extraWorkspaceName(data)].filter(Boolean).join(' · ')}</span>
          {corporate && brand.credit && <span>{DAYBOOK_CREDIT}</span>}
        </footer>
      </main>
      {/* The notice after an action, as on the team desk (Phase 5 of the Daybook standard): bottom centre,
          where it stays in view after a reply at the end of a long chat. A success leaves on its own; an
          error stays until it is closed. Both regions are always mounted so screen readers announce them. */}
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
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
        {notice && !error && (
          <div className="toast">
            <CheckCircle2 size={18} aria-hidden="true" />
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}

type ClientMessageSubmission = {
  replyToMessageId?: number | null;
  body: string;
  bodyFormat?: 'plain' | 'markdown';
  draftId: string;
  attachmentIds: string[];
  operationId: string;
};
function ClientComposer({
  memberId,
  ticketId,
  busy,
  onSend,
  replyTarget,
  onClearReply,
}: {
  memberId: string;
  ticketId: number;
  busy: boolean;
  replyTarget: Message | null;
  onClearReply: () => void;
  onSend: (payload: ClientMessageSubmission) => Promise<boolean>;
}) {
  const { message, persistent, edit, complete, setReferences } = useTicketDraft({ memberId, role: 'client', ticketId });
  const scope = `${ticketDraftKey({ memberId, role: 'client', ticketId })}.reply`;
  const attachments = useDraftAttachments(scope, 'reply', ticketId);
  const resolvedQuote = useDraftQuote({ memberId, role: 'client', ticketId }, 'reply', message.replyToMessageId),
    quote = resolvedQuote.quote;
  useEffect(() => {
    if (!replyTarget) return;
    if (replyTarget.kind !== 'note' && replyTarget.ticketId === ticketId)
      setReferences('reply', { replyToMessageId: replyTarget.id });
    onClearReply();
  }, [replyTarget, ticketId, setReferences, onClearReply]);
  return (
    <form
      className="client-composer ticket-chat-composer reply"
      onSubmit={async event => {
        event.preventDefault();
        if (busy || !message.body.trim() || !attachments.canSubmit || resolvedQuote.loading || resolvedQuote.error)
          return;
        const payload = {
          body: message.body,
          ...attachments.payload(),
          bodyFormat: 'markdown' as const,
          ...('replyToMessageId' in message ? { replyToMessageId: message.replyToMessageId } : {}),
        };
        const operations = getDraftOperations();
        if (await onSend({ ...payload, operationId: operations.forPayload(scope, payload) })) {
          complete(message);
          attachments.complete();
          operations.clear(scope);
        }
      }}
    >
      {!persistent && (
        <p className="draft-notice" role="status">
          Este navegador no guarda borradores: si recargas o cierras la página, pierdes el texto.
        </p>
      )}
      {message.replyToMessageId && (
        <div className="ticket-reply-banner">
          <span>
            <strong>
              {quote
                ? `Respondiendo a ${quote.author}`
                : resolvedQuote.loading
                  ? 'Comprobando cita…'
                  : 'Cita pendiente de comprobar'}
            </strong>
            {quote && <small>{quote.body.slice(0, 180)}</small>}
            {resolvedQuote.error && (
              <>
                <small role="alert">{resolvedQuote.error}</small>
                <button type="button" className="text-button" onClick={resolvedQuote.retry}>
                  Reintentar cita
                </button>
              </>
            )}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Quitar cita"
            onClick={() => setReferences('reply', {})}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <MessageEditor
        compact
        id="client-reply"
        label="Añadir una respuesta"
        value={message.body}
        onChange={value => {
          edit(value);
          // An empty field has nothing left to send: a failed attempt on record would bring the text back on reload.
          if (!value.trim() && !busy) getDraftOperations().clear(scope);
        }}
        disabled={busy}
        rows={5}
        placeholder="Escribe tu respuesta o añade información…"
      />
      <AttachmentComposer controls={attachments} disabled={busy} />
      <div className="composer-footer">
        <span>Compartida con quienes tienen acceso a este ticket.</span>
        <button
          className="primary"
          disabled={
            busy ||
            !message.body.trim() ||
            !attachments.canSubmit ||
            resolvedQuote.loading ||
            Boolean(resolvedQuote.error)
          }
        >
          {busy ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}Enviar respuesta
        </button>
      </div>
    </form>
  );
}
