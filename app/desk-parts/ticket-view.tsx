'use client';
import { useTicketConversation } from '@/hooks/use-ticket-search';
import { TicketCategoryPanel } from './ticket-category';
import { isFinished, statusOptions } from '../../lib/ticket-status';
import { isTestTicket } from '@/lib/test-data';
import { ticketDraftKey } from '@/lib/ticket-drafts';
import { ArrowLeft, CheckCheck, Clock3 } from 'lucide-react';
import { Combobox } from '../combobox';
import { type TicketPatch } from '@/lib/ticket-overlay';
import { type Member, type Ticket, type TicketPriority, type TicketStatus, type Workspace } from '../../lib/types';
import { TicketRelationsPanel } from '../automation';
import { MailTracking } from '../mail-tracking';
import { TicketEquipment } from '../own-equipment';
import { FulfillmentPanel } from '../fulfillment-panel';
import { TicketServiceContextPanel } from '../service-context';
import { AssignmentControls, TicketActivity, TicketCompanyLink } from '../team-tools';
import { TicketChat } from '../ticket-chat';
import { TicketDetails } from '../ticket-details';
import { TicketPresence } from '../ticket-presence';
import { TicketOrganizationPanel } from '../work-organization';
import { PRIORITY, fmtDate, Avatar, Status, Priority, request, DeskRun, ReplyTarget, type SendMessage } from './shared';
import { StaffComposer } from './staff-composer';
import { useBitaTicketHelp } from '../bita-suggestions';
import { useRef, useState } from 'react';
import { type Message } from '../../lib/types';
import { dropPending, pendingMessage } from '@/lib/pending-messages';
import { plazoChip } from '@/lib/ticket-plazo';
import { navigateDesk } from '@/lib/desk-url';
import { contactPhoneHref } from '@/lib/contact-phone';
import { plazoDelTicket } from '@/lib/ticket-plazo';
import { useCambios } from '@/hooks/use-movimiento';
import { TicketStub } from '../talon';
import { PRIORITY_SOURCE_LABELS } from '@/lib/ticket-priority';

export function TicketView({
  data,
  current,
  conversation,
  busy,
  isAdmin,
  now,
  accessKey,
  sendMessage,
  email,
  clientMembers,
  replyTarget,
  setReplyTarget,
  run,
  refresh,
  change,
  savingField,
  onAssigned,
  onBack,
  onAskBita,
}: {
  data: Workspace;
  current: Ticket;
  conversation: ReturnType<typeof useTicketConversation>;
  busy: boolean;
  isAdmin: boolean;
  now: number;
  accessKey: string;
  sendMessage: SendMessage;
  email: string;
  clientMembers: Member[];
  replyTarget: ReplyTarget;
  setReplyTarget: (value: ReplyTarget) => void;
  run: DeskRun;
  refresh: () => Promise<unknown>;
  change: (ticket: Ticket, body: TicketPatch, offerUndo?: boolean) => Promise<boolean>;
  savingField: (key: keyof Ticket) => boolean;
  onAssigned: (ticket: Ticket) => void;
  onBack: () => void;
  /** Present only when Bita is available for this person. */
  onAskBita?: (text: string) => void;
}) {
  // The requester's contact mobile, from the team's member list (clients never receive that list).
  const requesterPhone = data.members.find(member => member.id === current.requesterMemberId)?.phone ?? null;
  // El talón junto al número se perfora cuando el ticket pasa a terminado mientras se mira, no al abrirlo.
  const finished = isFinished(current.status);
  const perforaciones = useCambios(finished);
  const plazo = plazoDelTicket(current, now);
  // F2: where the priority came from («Por categoría» / «Manual»). The desk is team only; a default priority has none.
  const origin = current.prioritySource ? PRIORITY_SOURCE_LABELS[current.prioritySource] : null;
  const bitaHelp = useBitaTicketHelp({
    ticketId: current.id,
    onAsk: onAskBita,
    onOpenTicket: id => navigateDesk({ ticketId: id }),
  });
  // Replies and notes being sent: shown in the conversation at once, «Enviando…», until the server answers.
  const [pending, setPending] = useState<Message[]>([]);
  const pendingSeq = useRef(0);
  const viewer = data.viewer;
  const send = async (message: Parameters<SendMessage>[1]) => {
    if (!viewer) return false;
    const copy = pendingMessage(++pendingSeq.current, viewer, current.id, message, Date.now());
    setPending(list => [...list, copy]);
    const saved = await sendMessage(current.id, message);
    // Same render: the pending copy leaves and the stored message arrives (with the chat's arrival animation).
    setPending(list => dropPending(list, copy.id));
    if (saved) conversation.adopt(saved);
    return Boolean(saved);
  };
  return (
    <>
      <button className="back-button" onClick={onBack}>
        <ArrowLeft size={16} />
        Volver a la bandeja
      </button>
      <div className="page-heading">
        <div>
          <div className="ticket-meta">
            <TicketStub key={perforaciones} id={current.id} punched={finished} mini play={perforaciones > 0} />
            <Status ticket={current} />
            <Priority priority={current.priority} />
            {/* Who else is here: faces only when someone else is active (app/ticket-presence.tsx). */}
            {data.viewer && (
              <TicketPresence key={`${data.viewer.id}:${current.id}`} ticketId={current.id} memberId={data.viewer.id} />
            )}
          </div>
          <h1 className="ticket-title">{current.subject}</h1>
          <p>
            Creado el {fmtDate(current.createdAt)} · {current.department}
          </p>
        </div>
        <div className="heading-actions">
          {current.status === 'resolved' && (
            <button
              className="secondary"
              disabled={savingField('status')}
              onClick={() => {
                void change(current, { status: 'open' });
              }}
            >
              Reabrir ticket
            </button>
          )}
          <button
            className="primary"
            disabled={savingField('status')}
            onClick={() => {
              void change(current, {
                status: current.status === 'resolved' ? 'closed' : current.status === 'closed' ? 'open' : 'resolved',
              });
            }}
          >
            <CheckCheck size={17} />
            {current.status === 'resolved'
              ? 'Cerrar ticket'
              : current.status === 'closed'
                ? 'Reabrir ticket'
                : 'Marcar solucionado'}
          </button>
        </div>
      </div>
      {bitaHelp.results}
      <div className="detail-grid">
        {/* Only a wrapper: the chat inside is the «Conversación del ticket» region, named by its own heading. */}
        <div className="conversation ticket-chat-panel">
          <TicketChat
            key={`${data.viewer!.id}:${current.id}`}
            ticketId={current.id}
            collaboration={Boolean(data.evolution?.features.collaboration)}
            onReplyTo={message => setReplyTarget({ memberId: data.viewer!.id, ticketId: current.id, message })}
            messages={pending.length ? [...conversation.messages, ...pending] : conversation.messages}
            viewerId={data.viewer!.id}
            staff
            hasOlder={conversation.hasOlder}
            loadingOlder={conversation.loadingOlder}
            onLoadOlder={conversation.loadOlder}
            loading={conversation.loading}
            error={conversation.error}
            title="Conversación del ticket"
            headerActions={bitaHelp.menu}
          >
            {data.viewer && (
              <StaffComposer
                key={ticketDraftKey({ memberId: data.viewer.id, role: data.viewer.role, ticketId: current.id })}
                ticket={current}
                viewer={data.viewer}
                replyTarget={
                  replyTarget?.memberId === data.viewer.id && replyTarget.ticketId === current.id
                    ? replyTarget.message
                    : null
                }
                onClearReply={() => setReplyTarget(null)}
                collaboration={Boolean(data.evolution?.features.collaboration)}
                members={data.members}
                savedReplies={data.savedReplies || []}
                bitaDraft={Boolean(onAskBita)}
                legacyEmail={email}
                onSave={send}
              />
            )}
          </TicketChat>
        </div>
        <TicketDetails>
          <div className="detail-fields">
            <label>
              Estado
              <select
                value={current.status === 'pending' ? 'open' : current.status}
                disabled={savingField('status')}
                aria-busy={savingField('status')}
                onChange={e => {
                  void change(current, { status: e.target.value as TicketStatus });
                }}
              >
                {statusOptions(current).map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="priority-field">
              <label>
                Prioridad
                <select
                  value={current.priority}
                  disabled={savingField('priority')}
                  aria-busy={savingField('priority')}
                  aria-describedby={origin ? `priority-origin-${current.id}` : undefined}
                  onChange={e => {
                    void change(current, { priority: e.target.value as TicketPriority });
                  }}
                >
                  {Object.entries(PRIORITY).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              {origin && (
                <span
                  id={`priority-origin-${current.id}`}
                  className="priority-origin"
                  data-source={current.prioritySource}
                >
                  {origin}
                </span>
              )}
            </div>
            {data.viewer && (
              <AssignmentControls
                key={`assignment:${current.id}`}
                ticket={current}
                members={data.members}
                viewerId={data.viewer.id}
                busy={savingField('assigneeMemberId')}
                onSaved={onAssigned}
                onConflict={() => {
                  void refresh();
                }}
              />
            )}
            <TicketCategoryPanel
              key={`category:${current.id}`}
              ticket={current}
              disabled={busy}
              onSave={category => {
                void run(
                  () => request(`/api/tickets/${current.id}`, 'PATCH', { category, expectedVersion: current.version }),
                  'Clasificación actualizada',
                );
              }}
            />
            {data.viewer && (
              <FulfillmentPanel
                key={`${data.viewer.id}:${current.id}:fulfillment`}
                memberId={data.viewer.id}
                ticketId={current.id}
                refreshKey={current.version}
                busy={busy}
                run={run}
              />
            )}
            <Combobox
              label="Cuenta del cliente"
              value={current.requesterMemberId || ''}
              disabled={savingField('requesterMemberId')}
              busy={savingField('requesterMemberId')}
              options={[
                { value: '', label: 'Sin cuenta vinculada' },
                ...(current.requesterMemberId && !clientMembers.some(member => member.id === current.requesterMemberId)
                  ? [
                      {
                        value: current.requesterMemberId,
                        label: `${current.requesterName} · sin acceso activo`,
                        disabled: true,
                      },
                    ]
                  : []),
                ...clientMembers.map(member => ({ value: member.id, label: member.name, hint: member.email })),
              ]}
              onChange={value => {
                void change(current, { requesterMemberId: value || null });
              }}
              description="La cuenta elegida podrá consultar este ticket y las respuestas públicas."
            />
            {isAdmin ? (
              <TicketCompanyLink
                key={`${current.id}:${current.customerCompanyId}`}
                ticket={current}
                companies={data.companies || []}
                busy={busy}
                run={run}
              />
            ) : (
              <p className="assignment-note">
                Empresa:{' '}
                {data.companies?.find(company => company.id === current.customerCompanyId)?.name || 'Sin empresa'}
              </p>
            )}
            <label>
              Departamento
              <select
                value={current.department}
                disabled={savingField('department')}
                aria-busy={savingField('department')}
                onChange={e => {
                  void change(current, { department: e.target.value });
                }}
              >
                {[...new Set([...data.settings.departments, current.department])].map(a => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <div className={`sla-card${plazo.vencido ? ' late' : ''}`}>
              <Clock3 size={18} />
              <div>
                <strong>{plazo.texto === 'Completado' ? plazoChip(current, now).texto : plazo.texto}</strong>
                {plazo.barra && (
                  // La barra repite lo que dice el texto: verde, ámbar desde el 75 % y roja al vencer.
                  <span className="sla-progress" data-tramo={plazo.barra.tramo} aria-hidden="true">
                    <span style={{ transform: `scaleX(${plazo.barra.fraccion})` }} />
                  </span>
                )}
                <small>Plazo: {fmtDate(current.dueAt)}</small>
              </div>
            </div>
          </div>
          <div className="requester">
            <span className="eyebrow">SOLICITANTE</span>
            <div>
              <Avatar name={current.requesterName} />
              <strong>{current.requesterName}</strong>
            </div>
            <a href={`mailto:${current.requesterEmail}`}>{current.requesterEmail}</a>
            {requesterPhone && (
              <a href={contactPhoneHref(requesterPhone)} aria-label={`Llamar al ${requesterPhone}`}>
                {requesterPhone}
              </a>
            )}
            {data.viewer && (
              <TicketEquipment
                key={`${data.viewer.id}:${current.id}`}
                memberId={data.viewer.id}
                ticketId={current.id}
                refreshKey={current.version}
              />
            )}
          </div>
          {/* At the bottom of the details: a rare, admin-only switch, out of the way of the conversation. */}
          {isAdmin && (
            <div className="test-ticket-control">
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(current.isTest)}
                  disabled={busy}
                  onChange={event => {
                    void run(
                      () =>
                        request(`/api/tickets/${current.id}`, 'PATCH', {
                          isTest: event.target.checked,
                          expectedVersion: current.version,
                        }),
                      'Marca de prueba actualizada',
                    );
                  }}
                />{' '}
                Ticket de prueba
              </label>
              <small>
                {isTestTicket(current, data.members)
                  ? 'Excluido de métricas por defecto. El contenido se conserva.'
                  : 'Incluido en métricas.'}
                {!current.isTest && isTestTicket(current, data.members)
                  ? ' La cuenta solicitante está marcada como prueba.'
                  : ''}
              </small>
            </div>
          )}
        </TicketDetails>
      </div>
      {data.evolution?.features.organization && (
        <TicketOrganizationPanel
          key={`org:${accessKey}:${current.id}`}
          ticketId={current.id}
          memberId={data.viewer!.id}
          staff
          members={data.members}
          refreshKey={current.version}
          onChanged={() => {
            void refresh();
          }}
        />
      )}
      {data.evolution?.features.serviceContext && (
        <TicketServiceContextPanel
          key={`service:${accessKey}:${current.id}:${current.customerCompanyId}`}
          memberId={data.viewer!.id}
          ticketId={current.id}
          companyId={current.customerCompanyId}
        />
      )}
      {data.evolution?.features.automation && (
        <TicketRelationsPanel
          key={`relations:${accessKey}:${current.id}`}
          memberId={data.viewer!.id}
          ticketId={current.id}
          refreshKey={current.version}
          onChanged={() => {
            void refresh();
          }}
        />
      )}
      <TicketActivity
        key={`activity:${accessKey}:${current.id}`}
        ticketId={current.id}
        refreshKey={current.version}
        assigneeMemberId={current.assigneeMemberId ?? null}
        members={data.members}
        companies={data.companies || []}
      />
      <MailTracking key={`mail:${accessKey}:${current.id}`} ticketId={current.id} refreshKey={current.version} />
    </>
  );
}
