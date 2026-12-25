'use client';
import { useDraftAttachments } from '@/hooks/use-draft-attachments';
import { getDraftOperations } from '@/lib/draft-operations';
import {
  clearNewTicketDraft,
  readNewTicketDraft,
  readNewTicketOrganization,
  writeNewTicketDraft,
  writeNewTicketOrganization,
} from '@/lib/new-ticket-draft';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { type Member, type Settings } from '../../lib/types';
import { equipmentLabel } from '../../lib/client-equipment-model';
import { companyFieldsAfterRequesterChange } from '../../lib/new-ticket-requester';
import { REQUIREMENTS } from '../../lib/ticket-category-model';
import { creationPriorityHint } from '../../lib/ticket-priority';
import { useClientEquipment } from '../own-equipment';
import { AttachmentComposer } from '../attachments';
import { Combobox } from '../combobox';
import { KnowledgeSuggestions } from '../knowledge';
import { type OrganizationRequestValue, RequestOrganizationFields } from '../work-organization';
import { PRIORITY } from './shared';

export function TicketForm({
  viewer,
  settings,
  members,
  busy,
  onCancel,
  onSubmit,
  organizationEnabled,
  knowledgeEnabled,
}: {
  knowledgeEnabled: boolean;
  organizationEnabled: boolean;
  viewer: Member;
  settings: Settings;
  members: Member[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (body: unknown) => Promise<boolean>;
}) {
  const scope = `${viewer.id}:${viewer.role}:new-ticket`;
  const [initialDraft] = useState(() => readNewTicketDraft(scope));
  const [requesterId, setRequesterId] = useState(initialDraft.requesterMemberId || '');
  const [knowledgeQuery, setKnowledgeQuery] = useState(initialDraft.subject || '');
  // F2: only to word the hint; the select stays uncontrolled and the draft keeps its value.
  const [priorityChoice, setPriorityChoice] = useState(initialDraft.priority ?? '');
  const [organizationRequest, setOrganizationRequest] = useState<OrganizationRequestValue>(() =>
    readNewTicketOrganization(scope),
  );
  const changeOrganizationRequest = (value: OrganizationRequestValue) => {
    setOrganizationRequest(value);
    writeNewTicketOrganization(scope, value);
  };
  // Set when choosing another client cleared company fields already filled in, so it is said, not silent.
  const [clearedCompanyFields, setClearedCompanyFields] = useState(false);
  const attachments = useDraftAttachments(scope, 'request');
  const clients = members.filter(member => member.role === 'client' && member.status !== 'revoked');
  const staff = members.filter(member => member.role !== 'client' && member.status === 'active');
  const requester = clients.find(member => member.id === requesterId);
  const clientEquipment = useClientEquipment(viewer.id, requester?.id ?? '');
  // The equipment the ticket is about. Untouched, it follows the client's only piece (if just one).
  const [assetChoice, setAssetChoice] = useState<{ requesterId: string; assetId: string } | null>(null);
  const assetId =
    assetChoice?.requesterId === requesterId
      ? assetChoice.assetId
      : clientEquipment.length === 1
        ? clientEquipment[0].id
        : '';
  return (
    <form
      className="form"
      onChange={event => {
        const values = Object.fromEntries(new FormData(event.currentTarget).entries());
        writeNewTicketDraft(
          scope,
          Object.fromEntries(
            Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
          ),
        );
      }}
      onSubmit={e => {
        e.preventDefault();
        if (!attachments.canSubmit) return;
        const form = new FormData(e.currentTarget);
        const body: Record<string, unknown> = Object.fromEntries(form.entries());
        if (body.assigneeMemberId === '__auto__') delete body.assigneeMemberId;
        else body.assigneeMemberId = body.assigneeMemberId || null;
        if (requesterId) body.requesterMemberId = requesterId;
        else delete body.requesterMemberId;
        if (!body.requirement) delete body.requirement;
        if (!body.priority) delete body.priority;
        if (requester && assetId && clientEquipment.some(item => item.id === assetId)) body.assetId = assetId;
        Object.assign(body, attachments.payload());
        if (organizationRequest.requestTypeId || Object.keys(organizationRequest.fieldValues || {}).length)
          Object.assign(body, organizationRequest);
        const operationId = getDraftOperations().forPayload(scope, body);
        void onSubmit({ ...body, operationId }).then(ok => {
          if (ok) {
            attachments.complete();
            clearNewTicketDraft(scope);
            getDraftOperations().clear(scope);
          }
        });
      }}
    >
      <p className="form-intro">
        Vincula la cuenta del cliente para que pueda consultar y responder este ticket en su portal.
      </p>
      <div className="form-grid">
        <div className="full">
          {/* The same searchable list as the ticket's own «Cuenta del cliente», with the email as the hint. */}
          <Combobox
            label="Cuenta del cliente"
            name="requesterMemberId"
            value={requesterId}
            disabled={busy}
            options={[
              { value: '', label: 'Registrar sin cuenta vinculada' },
              ...clients.map(member => ({ value: member.id, label: member.name, hint: member.email })),
            ]}
            onChange={value => {
              const next = clients.find(member => member.id === value);
              setRequesterId(value);
              // A choice from the list fires no change on the form, so the draft is kept here.
              writeNewTicketDraft(scope, { ...readNewTicketDraft(scope), requesterMemberId: value });
              const company = companyFieldsAfterRequesterChange(
                requester?.customerCompanyId,
                next?.customerCompanyId,
                organizationRequest,
              );
              setClearedCompanyFields(company.announce);
              if (company.clear) changeOrganizationRequest({});
            }}
          />
          {/* Always mounted, so a screen reader announces the line when it appears. */}
          <p className="form-intro" role="status">
            {clearedCompanyFields ? 'Se limpiaron los campos de la empresa anterior.' : ''}
          </p>
        </div>
        {requester ? (
          <div className="full staff-account-preview">
            <strong>{requester.name}</strong>
            {requester.email} ·{' '}
            {requester.status === 'invited'
              ? 'Podrá entrar cuando acepte su invitación.'
              : 'Podrá consultar la conversación desde su portal.'}
          </div>
        ) : (
          <>
            <label>
              Nombre del solicitante
              <input
                name="requesterName"
                defaultValue={initialDraft.requesterName}
                required
                maxLength={120}
                placeholder="Ej. Andrea Molina"
                disabled={busy}
              />
            </label>
            <label>
              Correo electrónico
              <input
                name="requesterEmail"
                defaultValue={initialDraft.requesterEmail}
                type="email"
                required
                maxLength={254}
                placeholder="andrea@empresa.com"
                disabled={busy}
              />
            </label>
          </>
        )}
        <label className="full">
          Asunto
          <input
            name="subject"
            defaultValue={initialDraft.subject}
            onChange={event => setKnowledgeQuery(event.target.value)}
            required
            maxLength={160}
            placeholder="Resume la solicitud en una frase"
            disabled={busy}
            autoFocus
          />
        </label>
        <label>
          Departamento
          <select name="department" defaultValue={initialDraft.department} disabled={busy}>
            {settings.departments.map(department => (
              <option key={department}>{department}</option>
            ))}
          </select>
        </label>
        <div className="priority-choice">
          <label>
            Prioridad
            {/* F2: left on «Según el solicitante» the server derives it from the requester category (none is sent). */}
            <select
              name="priority"
              defaultValue={initialDraft.priority ?? ''}
              disabled={busy}
              aria-describedby="new-ticket-priority-hint"
              onChange={event => setPriorityChoice(event.target.value)}
            >
              <option value="">Según el solicitante</option>
              {Object.entries(PRIORITY).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {/* Outside the label, so the select keeps the name «Prioridad»; announced when the requester changes. */}
          <p id="new-ticket-priority-hint" className="field-hint" role="status">
            {creationPriorityHint({ viewerRole: viewer.role, requester: requester ?? null, chosen: priorityChoice })}
          </p>
        </div>
        <label className={requester && clientEquipment.length ? '' : 'full'}>
          Tipo de solicitud
          <select name="requirement" defaultValue={initialDraft.requirement || ''} disabled={busy}>
            <option value="">Una falla o consulta</option>
            {REQUIREMENTS.map(item => (
              <option key={item.id} value={item.id}>
                Un pedido: {item.label}
              </option>
            ))}
          </select>
        </label>
        {requester && clientEquipment.length > 0 && (
          <label>
            ¿Sobre qué equipo?
            <select
              value={assetId}
              disabled={busy}
              onChange={event => setAssetChoice({ requesterId, assetId: event.target.value })}
            >
              <option value="">No es sobre un equipo</option>
              {clientEquipment.map(item => (
                <option key={item.id} value={item.id}>
                  {equipmentLabel(item)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="full">
          Responsable
          <select name="assigneeMemberId" defaultValue={initialDraft.assigneeMemberId ?? '__auto__'} disabled={busy}>
            <option value="__auto__">Automático según reglas</option>
            <option value="">Sin asignar (manual)</option>
            {staff.map(member => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label className="full">
          Descripción
          <textarea
            name="body"
            defaultValue={initialDraft.body}
            required
            maxLength={20000}
            rows={5}
            placeholder="Qué falla, desde cuándo y qué se ha probado."
            disabled={busy}
          />
        </label>
      </div>
      {knowledgeEnabled && (
        <KnowledgeSuggestions key={`${viewer.id}:${viewer.role}`} memberId={viewer.id} query={knowledgeQuery} />
      )}
      {organizationEnabled && (
        <RequestOrganizationFields
          key={`${viewer.id}:${requester?.customerCompanyId || 'none'}`}
          memberId={viewer.id}
          companyId={requester?.customerCompanyId}
          staff
          value={organizationRequest}
          onChange={changeOrganizationRequest}
          disabled={busy}
        />
      )}
      <AttachmentComposer controls={attachments} disabled={busy} />
      <div className="form-footer">
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
        <button disabled={busy || !attachments.canSubmit} className="primary">
          <Plus size={16} />
          Crear ticket
        </button>
      </div>
    </form>
  );
}
