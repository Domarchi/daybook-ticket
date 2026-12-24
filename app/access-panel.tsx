'use client';
import { formatDateTime } from '@/lib/date-format';
import { pluralWord } from '@/lib/plural';
import { daybookFetch } from '@/lib/browser-request';

import { useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { MailStatus, Member, MemberRole, Workspace } from '../lib/types';
import { COMPANY_MANAGER_LABEL, memberRoleLabel, ROLE_LABELS } from '../lib/role-labels';
import './access-panel.css';
import './admin-lists.css';
import { CompaniesPanel, MemberCompanyEditor } from './team-tools';
import { EQUIPMENT_KINDS } from '../lib/client-equipment-model';
import { contactPhoneHref } from '../lib/contact-phone';
import { EmptyState } from './estados';
import { MemberImportPanel } from './member-import';
import { PendingInvitationsPanel } from './invitation-links';
import { AccessRequestsPanel } from './access-requests-panel';
import { invitationState, invitationStateLabel } from '../lib/invitation-links-model';
import { workspaceStorageKey } from '../lib/workspace-client';
import { filterDirectory } from '../lib/access-directory';
import {
  InviteAttributeFields,
  MemberAttributeFilters,
  MemberAttributesEditor,
  MemberJobAreaCell,
  MemberTierBadge,
} from './member-attributes-editor';
import { canSetUserTier, inviteAttributeBody } from '../lib/member-attributes-model';
import {
  INVITE_DRAFT_KEY,
  clearInviteDraft,
  readInviteDraft,
  saveInviteDraft,
  sessionDraftStorage,
  type InviteDraft,
} from '../lib/verification-resume';

// F7: one vocabulary for every screen that shows a role (lib/role-labels.ts).
export { ROLE_LABELS };
const shortDateTime = (iso: string) => formatDateTime(iso, 'compact');
const MEMBER_STATUS = { invited: 'Invitación pendiente', active: 'Activo', revoked: 'Acceso revocado' };
type Run = (action: () => Promise<unknown>, message: string, undo?: { run: () => void }) => Promise<boolean>;

async function request<T = unknown>(path: string, method: string, body: unknown): Promise<T> {
  const response = await daybookFetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result === 'object' && 'error' in result ? result.error : null;
    // The status travels with the message: a 428 means this tab is going to verify identity and will come back.
    throw Object.assign(new Error(typeof message === 'string' ? message : 'No se pudo completar la operación.'), {
      status: response.status,
    });
  }
  return result as T;
}

export function AccessPanel({ data, busy, run }: { data: Workspace; busy: boolean; run: Run }) {
  // What was typed before an identity check interrupted «Crear invitación» (see lib/verification-resume.ts).
  const [restored, setRestored] = useState<InviteDraft | null>(() =>
    readInviteDraft(sessionDraftStorage(), workspaceStorageKey(INVITE_DRAFT_KEY), Date.now()),
  );
  const [creating, setCreating] = useState(() => restored !== null);
  const active = data.members.filter(member => member.status !== 'revoked');
  const teamCount = active.filter(member => member.role !== 'client').length,
    clientCount = active.filter(member => member.role === 'client').length,
    invitedCount = data.members.filter(member => member.status === 'invited').length;
  const [importing, setImporting] = useState(false);
  // When the list was opened: enough to tell which links still work, without re-rendering every minute.
  const [now] = useState(() => new Date());
  const [inviteRole, setInviteRole] = useState<MemberRole>(() =>
    restored?.role === 'agent' || (restored?.role === 'admin' && data.viewer?.role === 'owner')
      ? restored.role
      : 'client',
  );
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  // F1: filters by area ('all', 'none' or an area id) and by category ('all' or a tier).
  const [areaFilter, setAreaFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  // One person at a time is open for changes; the list itself is read-only so a role is never changed by accident.
  const [editing, setEditing] = useState<string | null>(null);
  // The one link on screen: an invitation, or a password reset link (Fase 7). Both are shown only once.
  const [invitation, setInvitation] = useState<{
    memberId: string;
    email: string;
    url: string;
    kind?: 'reset';
    expiresAt?: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const invitationInput = useRef<HTMLInputElement>(null);
  const isOwner = data.viewer?.role === 'owner';
  const canManage = (member: Member) =>
    member.role !== 'owner' && member.id !== data.viewer?.id && (isOwner || member.role !== 'admin');
  const roles: MemberRole[] = isOwner ? ['client', 'agent', 'admin'] : ['client', 'agent'];
  const companyNames = new Map((data.companies || []).map(company => [company.id, company.name]));
  // F1: the category is the administration's: only an owner or an admin sees it, filters by it and sets it.
  const canSetTier = canSetUserTier(data.viewer?.role);
  const areas = data.areas ?? [];
  const areaNames = new Map(areas.map(area => [area.id, area.name]));
  const needle = search.trim();
  const rows = filterDirectory(data.members, {
    filter,
    search,
    companyNames,
    areaNames,
    area: areaFilter,
    // Only the administration has the category filter; for anybody else it stays 'all'.
    tier: tierFilter,
  });

  const forgetDraft = () => {
    clearInviteDraft(sessionDraftStorage(), workspaceStorageKey(INVITE_DRAFT_KEY));
    setRestored(null);
  };
  const invite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // Kept until the invitation exists: an identity check on the way (428) leaves this page and comes back.
    saveInviteDraft(
      sessionDraftStorage(),
      workspaceStorageKey(INVITE_DRAFT_KEY),
      Object.fromEntries(form.entries()),
      Date.now(),
    );
    let verifying = false;
    const created = await run(async () => {
      const role = form.get('role');
      const model = String(form.get('model') ?? '').trim();
      const assetTag = String(form.get('assetTag') ?? ''),
        serial = String(form.get('serial') ?? '');
      // Equipment is optional: both empty means the person registers it the first time they enter.
      const withEquipment = Boolean(assetTag.trim() || serial.trim());
      const result = await request<{ member: Member; invitationUrl: string }>('/api/members', 'POST', {
        name: form.get('name'),
        email: form.get('email'),
        role,
        ...(role === 'client'
          ? {
              customerCompanyId: form.get('customerCompanyId') || undefined,
              phone: String(form.get('phone') ?? ''),
              // F1: job title, area and (administration only) category.
              ...inviteAttributeBody(form, canSetTier),
              ...(withEquipment
                ? { equipment: { assetTag, kind: form.get('equipmentKind'), serial, ...(model ? { model } : {}) } }
                : {}),
            }
          : {}),
      }).catch((reason: unknown) => {
        verifying = (reason as { status?: unknown })?.status === 428;
        throw reason;
      });
      setInvitation({ memberId: result.member.id, email: result.member.email, url: result.invitationUrl });
      setCopied(false);
    }, 'Invitación creada');
    // Kept only for the trip to «Seguridad»; any other outcome leaves the form as it is on screen.
    if (!verifying) forgetDraft();
    if (created) setCreating(false);
  };

  const renew = (member: Member) =>
    run(async () => {
      const result = await request<{ invitationUrl: string }>(`/api/members/${member.id}/invite`, 'POST', {});
      setInvitation({ memberId: member.id, email: member.email, url: result.invitationUrl });
      setCopied(false);
    }, 'Nuevo enlace de invitación creado');

  const resetLink = (member: Member) =>
    run(async () => {
      const result = await request<{ url: string; expiresAt: string; email: string }>(
        `/api/members/${member.id}/password-reset`,
        'POST',
        {},
      );
      setInvitation({
        memberId: member.id,
        email: result.email,
        url: result.url,
        kind: 'reset',
        expiresAt: result.expiresAt,
      });
      setCopied(false);
    }, 'Enlace para nueva contraseña creado');

  const update = (
    member: Member,
    body: { role?: MemberRole; status?: 'active' | 'invited' | 'revoked'; isTest?: boolean },
  ) =>
    run(
      async () => {
        await request(`/api/members/${member.id}`, 'PATCH', body);
        if (invitation?.memberId === member.id && body.status === 'revoked') setInvitation(null);
      },
      body.status === 'revoked' ? 'Acceso revocado' : 'Acceso actualizado',
      // Revocar se revierte con «Restaurar acceso», así que no se pregunta: se
      // hace y el aviso ofrece «Deshacer» durante 10 s (Fase 5).
      body.status === 'revoked' && member.status !== 'revoked'
        ? { run: () => void update(member, { status: member.status }) }
        : undefined,
    );

  /** «Eliminar y anonimizar» (lib/member-erasure.ts): irreversible, so the administrator types ELIMINAR first. */
  const erase = (member: Member) => {
    const typed = window.prompt(
      `Esto elimina la cuenta de ${member.name} y reemplaza su nombre, correo y celular por «Persona eliminada» en todo el espacio. Sus tickets quedan como registro, sin su nombre. No se puede deshacer.\n\nEscribe ELIMINAR para confirmar.`,
    );
    if (typed?.trim().toUpperCase() !== 'ELIMINAR') return;
    return run(async () => {
      await request(`/api/members/${member.id}/erase`, 'POST', { confirmation: 'ELIMINAR' });
      if (invitation?.memberId === member.id) setInvitation(null);
    }, 'Cuenta eliminada y datos anonimizados');
  };

  const copy = async () => {
    if (!invitation) return;
    try {
      await navigator.clipboard.writeText(invitation.url);
      setCopied(true);
    } catch {
      invitationInput.current?.focus();
      invitationInput.current?.select();
    }
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Equipo y clientes</h1>
        </div>
        <div className="heading-actions">
          <button
            className="secondary"
            disabled={busy}
            aria-expanded={importing}
            onClick={() => {
              setImporting(!importing);
              setCreating(false);
            }}
          >
            <FileSpreadsheet size={17} />
            {importing ? 'Cerrar importación' : 'Importar clientes'}
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              // A new form always starts as a client invitation, whatever was chosen last time.
              if (!creating) setInviteRole('client');
              else forgetDraft();
              setCreating(!creating);
              setImporting(false);
            }}
          >
            {creating ? <X size={17} /> : <UserPlus size={17} />}
            {creating ? 'Cerrar formulario' : 'Invitar persona'}
          </button>
        </div>
      </div>
      {importing && <MemberImportPanel busy={busy} run={run} onClose={() => setImporting(false)} />}
      <div className="access-summary">
        <div>
          <Users size={21} />
          <strong>{teamCount}</strong>
          <span>{pluralWord(teamCount, 'persona en el equipo', 'personas en el equipo')}</span>
        </div>
        <div>
          <UserPlus size={21} />
          <strong>{clientCount}</strong>
          <span>{pluralWord(clientCount, 'cliente con acceso', 'clientes con acceso')}</span>
        </div>
        <div>
          <Mail size={21} />
          <strong>{invitedCount}</strong>
          <span>{pluralWord(invitedCount, 'invitación pendiente', 'invitaciones pendientes')}</span>
        </div>
      </div>
      {creating && (
        <section className="panel access-invite">
          <div className="section-head">
            <h2>Invitar persona</h2>
            <ShieldCheck size={18} />
          </div>
          <form className="form" onSubmit={invite}>
            {restored && (
              <p className="access-draft-notice" role="status">
                Recuperamos lo que habías escrito antes de verificar tu identidad. Revisa los datos y pulsa «Crear
                invitación».
              </p>
            )}
            <div className="form-grid">
              <label>
                Nombre
                <input
                  name="name"
                  required
                  maxLength={120}
                  placeholder="Nombre y apellido"
                  autoFocus
                  defaultValue={restored?.name}
                  disabled={busy}
                />
              </label>
              <label>
                Correo de acceso
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  placeholder="persona@empresa.com"
                  defaultValue={restored?.email}
                  disabled={busy}
                />
              </label>
              <label>
                Rol
                <select
                  name="role"
                  value={inviteRole}
                  onChange={event => setInviteRole(event.target.value as MemberRole)}
                  disabled={busy}
                >
                  {roles.map(role => (
                    <option value={role} key={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
              </label>
              {inviteRole === 'client' && (
                <fieldset className="access-client-equipment">
                  <legend>Empresa, contacto y equipo del cliente</legend>
                  <label>
                    Empresa
                    <select
                      name="customerCompanyId"
                      required
                      defaultValue={
                        data.companies.some(company => company.id === restored?.customerCompanyId)
                          ? restored?.customerCompanyId
                          : ''
                      }
                      disabled={busy}
                    >
                      <option value="" disabled>
                        {data.companies.length ? 'Selecciona la empresa' : 'Primero crea una empresa'}
                      </option>
                      {data.companies.map(company => (
                        <option value={company.id} key={company.id}>
                          {company.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Celular de contacto
                    <input
                      name="phone"
                      type="tel"
                      required
                      maxLength={40}
                      inputMode="tel"
                      autoComplete="off"
                      placeholder="+56 9 1234 5678"
                      defaultValue={restored?.phone}
                      disabled={busy}
                    />
                  </label>
                  <label>
                    ID del equipo (opcional)
                    <input
                      name="assetTag"
                      maxLength={64}
                      placeholder="Ej.: NB-0042"
                      autoComplete="off"
                      aria-describedby="access-asset-tag-help"
                      defaultValue={restored?.assetTag}
                      disabled={busy}
                    />
                  </label>
                  <label>
                    Tipo de equipo
                    <select
                      name="equipmentKind"
                      defaultValue={
                        EQUIPMENT_KINDS.some(kind => kind.id === restored?.equipmentKind)
                          ? restored?.equipmentKind
                          : 'computer'
                      }
                      disabled={busy}
                    >
                      {EQUIPMENT_KINDS.map(kind => (
                        <option value={kind.id} key={kind.id}>
                          {kind.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    N° de serie (opcional)
                    <input
                      name="serial"
                      maxLength={120}
                      autoComplete="off"
                      placeholder="Como en la etiqueta del fabricante"
                      defaultValue={restored?.serial}
                      disabled={busy}
                    />
                  </label>
                  <label>
                    Marca y modelo (opcional)
                    <input
                      name="model"
                      maxLength={120}
                      autoComplete="off"
                      placeholder="Ej.: Dell Latitude 5440"
                      defaultValue={restored?.model}
                      disabled={busy}
                    />
                  </label>
                  <p id="access-asset-tag-help" className="access-equipment-help">
                    El ID es el código de la etiqueta de inventario y la serie, la del fabricante. Si ese equipo ya
                    existe sin asignar en la empresa, se le asigna a este cliente. Si no los tienes, déjalos en blanco:
                    la persona registra su equipo la primera vez que entra.
                    {!data.companies.length &&
                      ' Crea la empresa en «Empresas», más abajo, antes de invitar al cliente.'}
                  </p>
                </fieldset>
              )}
              {inviteRole === 'client' && (
                <InviteAttributeFields areas={areas} canSetTier={canSetTier} busy={busy} restored={restored} />
              )}
              <div className="access-role-help">
                <p>
                  <strong>{ROLE_LABELS.client}:</strong> crea tickets y consulta los permitidos según su acceso.
                </p>
                <p>
                  <strong>{COMPANY_MANAGER_LABEL}:</strong> además ve los tickets de toda su empresa.
                </p>
                <p>
                  <strong>{ROLE_LABELS.agent}:</strong> atiende la bandeja compartida.
                </p>
                {isOwner && (
                  <p>
                    <strong>{ROLE_LABELS.admin}:</strong> además gestiona accesos y configuración.
                  </p>
                )}
              </div>
            </div>
            <div className="form-footer">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  forgetDraft();
                  setCreating(false);
                }}
              >
                Cancelar
              </button>
              <button className="primary" disabled={busy}>
                <Plus size={16} />
                Crear invitación
              </button>
            </div>
          </form>
        </section>
      )}
      {invitation && (
        <section
          className="access-invitation-result"
          aria-label={invitation.kind === 'reset' ? 'Enlace para nueva contraseña' : 'Enlace de invitación'}
        >
          <div>
            <span className="access-result-icon">
              {invitation.kind === 'reset' ? <KeyRound size={19} /> : <Check size={19} />}
            </span>
            <div>
              <h2>
                {invitation.kind === 'reset'
                  ? `Nueva contraseña para ${invitation.email}`
                  : `Invitación para ${invitation.email}`}
              </h2>
              <p>
                {invitation.kind === 'reset'
                  ? 'Entrega este enlace solo a esa persona, por un canal interno. Con él elige una contraseña nueva y se cierran sus sesiones abiertas.'
                  : 'Comparte este enlace con la persona invitada para que cree su contraseña.'}
              </p>
            </div>
            <button
              className="icon-button"
              aria-label={
                invitation.kind === 'reset' ? 'Ocultar enlace para nueva contraseña' : 'Ocultar enlace de invitación'
              }
              onClick={() => setInvitation(null)}
            >
              <X size={18} />
            </button>
          </div>
          <div className="access-link-field">
            <input
              ref={invitationInput}
              readOnly
              value={invitation.url}
              aria-label={invitation.kind === 'reset' ? 'Enlace para nueva contraseña' : 'Enlace de invitación'}
              onFocus={event => event.target.select()}
            />
            <button className="secondary" onClick={copy}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copiado' : 'Copiar enlace'}
            </button>
          </div>
          <small>
            {invitation.kind === 'reset'
              ? `Sirve una sola vez${invitation.expiresAt ? ` y vence el ${shortDateTime(invitation.expiresAt)}` : ''}. Si creas otro, este deja de funcionar. La contraseña actual sigue valiendo hasta que la cambie.`
              : data.mailStatus?.configured
                ? 'La notificación por correo se puede consultar en Ajustes del espacio.'
                : 'El correo aún no está configurado. Puedes compartir el enlace directamente.'}
          </small>
        </section>
      )}
      <CompaniesPanel companies={data.companies || []} busy={busy} run={run} />
      <PendingInvitationsPanel members={data.members.filter(canManage)} now={now} busy={busy} run={run} />
      <AccessRequestsPanel companies={data.companies || []} busy={busy} run={run} />
      <section className="panel">
        <div className="access-list-head">
          <h2>Directorio de accesos</h2>
          <div className="access-list-tools">
            <label className="admin-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Buscar persona</span>
              <input
                type="search"
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Buscar por nombre, correo, empresa, cargo o área"
                maxLength={120}
              />
            </label>
            <select
              aria-label="Filtrar personas por rol"
              value={filter}
              onChange={event => setFilter(event.target.value)}
            >
              <option value="all">Todas las personas</option>
              <option value="staff">Equipo</option>
              <option value="client">Usuarios</option>
              <option value="invited">Invitaciones pendientes</option>
            </select>
            <MemberAttributeFilters
              areas={areas}
              area={areaFilter}
              tier={tierFilter}
              canSetTier={canSetTier}
              onArea={setAreaFilter}
              onTier={setTierFilter}
            />
          </div>
        </div>
        <div className="access-table-scroll" tabIndex={0} role="region" aria-label="Personas del espacio">
          <table className="access-table">
            <thead>
              {/* F1 r2 (I-3): six columns with fixed widths (member-attributes.css), so «Editar» fits at 1280 px. */}
              <tr>
                <th className="access-col-person">Persona</th>
                <th className="access-col-role">{canSetTier ? 'Rol y categoría' : 'Rol'}</th>
                <th className="access-col-company">Empresa</th>
                <th className="access-col-job">Cargo y área</th>
                <th className="access-col-status">Estado</th>
                <th className="access-col-actions">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            {rows.map(member => {
              const open = editing === member.id && canManage(member);
              const state = invitationState(member, now);
              return (
                <tbody key={member.id} className={`access-member${open ? ' is-open' : ''}`}>
                  <tr>
                    <td>
                      <strong>
                        {member.name}
                        {member.id === data.viewer?.id && <span className="access-you">Tú</span>}
                      </strong>
                      <small>{member.email}</small>
                      {member.role === 'client' && (
                        <small className="access-phone">
                          {member.phone ? (
                            <>
                              <a href={contactPhoneHref(member.phone)}>{member.phone}</a>
                              {!member.phoneConfirmedAt && ' · sin confirmar'}
                            </>
                          ) : (
                            'Sin celular de contacto'
                          )}
                        </small>
                      )}
                      {member.isTest && <span className="status pending">Cuenta de prueba</span>}
                    </td>
                    <td data-label={canSetTier ? 'Rol y categoría' : 'Rol'}>
                      <span className="access-role">
                        <ShieldCheck size={14} aria-hidden="true" />
                        {memberRoleLabel(member)}
                      </span>
                      <MemberTierBadge member={member} canSetTier={canSetTier} />
                    </td>
                    <td data-label="Empresa">
                      {member.role === 'client' ? (
                        <>
                          {companyNames.get(member.customerCompanyId ?? '') ?? (
                            <span className="admin-muted">Sin empresa</span>
                          )}
                          {member.companyAccess === 'manager' && <small>Ve los tickets de toda la empresa</small>}
                        </>
                      ) : (
                        <span className="access-protected">Equipo interno</span>
                      )}
                    </td>
                    <MemberJobAreaCell member={member} areaNames={areaNames} />
                    <td data-label="Estado">
                      <span className={`access-status ${member.status}`}>{MEMBER_STATUS[member.status]}</span>
                      {state && (
                        <small className={`access-invitation-state${state === 'expired' ? ' is-expired' : ''}`}>
                          {invitationStateLabel(state, member.invitationExpiresAt)}
                        </small>
                      )}
                    </td>
                    <td>
                      {canManage(member) ? (
                        <button
                          type="button"
                          className="text-button access-edit"
                          aria-expanded={open}
                          aria-controls={open ? `access-edit-${member.id}` : undefined}
                          onClick={() => setEditing(open ? null : member.id)}
                        >
                          {open ? 'Cerrar' : 'Editar'}
                          <span className="sr-only">
                            {open ? ` la edición de ${member.name}` : ` a ${member.name}`}
                          </span>
                        </button>
                      ) : member.role === 'owner' ? (
                        <span className="access-protected">{ROLE_LABELS.owner}</span>
                      ) : null}
                    </td>
                  </tr>
                  {open && (
                    <tr className="admin-detail-row">
                      <td colSpan={6}>
                        <div
                          id={`access-edit-${member.id}`}
                          className="access-edit-panel"
                          role="group"
                          aria-label={`Editar a ${member.name}`}
                        >
                          <div className="access-edit-fields">
                            <label>
                              <span>Rol</span>
                              <select
                                aria-label={`Rol de ${member.name}`}
                                value={member.role}
                                disabled={busy || member.status === 'revoked'}
                                onChange={event => update(member, { role: event.target.value as MemberRole })}
                              >
                                {roles.map(role => (
                                  <option key={role} value={role}>
                                    {ROLE_LABELS[role]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {member.role === 'client' && (
                              <div className="access-edit-company">
                                <span>Empresa y tickets visibles</span>
                                <MemberCompanyEditor
                                  key={`${member.id}:${member.customerCompanyId}:${member.companyAccess}`}
                                  member={member}
                                  companies={data.companies || []}
                                  busy={busy}
                                  run={run}
                                />
                              </div>
                            )}
                            {member.role === 'client' && (
                              <MemberAttributesEditor
                                key={`${member.id}:${member.jobTitle}:${member.areaId}:${member.userTier}`}
                                member={member}
                                areas={areas}
                                canSetTier={canSetTier}
                                busy={busy}
                                run={run}
                              />
                            )}
                          </div>
                          <div className="access-row-actions">
                            {member.role === 'client' && (
                              <button
                                type="button"
                                className="text-button"
                                disabled={busy}
                                onClick={() => update(member, { isTest: !member.isTest })}
                              >
                                {member.isTest ? 'Quitar marca de prueba' : 'Marcar como prueba'}
                              </button>
                            )}
                            {member.status === 'invited' && (
                              <button className="text-button" disabled={busy} onClick={() => renew(member)}>
                                Renovar enlace
                              </button>
                            )}
                            {member.status === 'active' && member.hasAccount && (
                              <button
                                className="text-button"
                                disabled={busy}
                                aria-label={`Crear enlace para nueva contraseña de ${member.name}`}
                                onClick={() => resetLink(member)}
                              >
                                Enlace para nueva contraseña
                              </button>
                            )}
                            {member.status === 'revoked' ? (
                              <button
                                className="text-button"
                                disabled={busy}
                                onClick={() => update(member, { status: member.hasAccount ? 'active' : 'invited' })}
                              >
                                Restaurar acceso
                              </button>
                            ) : null}
                            {member.status === 'revoked' && member.name !== 'Persona eliminada' ? (
                              <button
                                className="text-button access-revoke"
                                disabled={busy}
                                aria-label={`Eliminar la cuenta de ${member.name} y anonimizar sus datos`}
                                onClick={() => void erase(member)}
                              >
                                Eliminar y anonimizar
                              </button>
                            ) : null}
                            {member.status === 'revoked' ? null : (
                              <button
                                className="text-button access-revoke"
                                disabled={busy}
                                onClick={() => update(member, { status: 'revoked' })}
                              >
                                Revocar acceso
                              </button>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
        </div>
        {rows.length === 0 && (
          <EmptyState
            icon={<Users size={22} />}
            title="Nadie en esta vista"
            text={needle ? 'Nadie coincide con la búsqueda.' : 'No hay personas con este rol.'}
          />
        )}
      </section>
      <div className="info-note access-privacy">
        <ShieldCheck size={18} />
        <p>
          Las cuentas marcadas como prueba y sus tickets quedan fuera de las métricas y encuestas por defecto; sus datos
          se conservan. Cada cliente ve sus tickets. Los contactos con acceso a toda su empresa también pueden consultar
          y responder los tickets vinculados a ella. Las notas internas siguen reservadas al equipo.
        </p>
      </div>
    </>
  );
}

export function MailPanel({ status, busy, run }: { status: MailStatus | null; busy: boolean; run: Run }) {
  const counts = status?.counts || {},
    delivery = status?.deliveryCounts || {};
  const pending = (counts.awaiting_configuration || 0) + (counts.queued || 0) + (counts.processing || 0);
  const on = Boolean(status?.configured);
  return (
    <section className="panel mail-panel">
      <div className="section-head">
        <h2>
          <Mail size={18} />
          Correo saliente
        </h2>
        <span className={`access-status ${on ? 'active' : ''}`}>{on ? 'Configurado' : 'Correo apagado'}</span>
      </div>
      {on ? (
        <div className="mail-panel-body">
          <p>Remitente: {status!.sender}</p>
          <div className="mail-counts">
            <div>
              <strong>{pending}</strong>
              <span>Pendientes</span>
            </div>
            <div>
              <strong>{counts.accepted || 0}</strong>
              <span>Aceptados por el proveedor</span>
            </div>
            <div>
              <strong>{delivery.delivered || 0}</strong>
              <span>Entrega confirmada</span>
            </div>
            <div>
              <strong>{delivery.bounced || 0}</strong>
              <span>Rebotados</span>
            </div>
            <div>
              <strong>{counts.failed || 0}</strong>
              <span>Fallidos</span>
            </div>
            <div>
              <strong>{counts.unknown || 0}</strong>
              <span>Por revisar</span>
            </div>
          </div>
          {status?.lastError && (
            <p className="mail-last-error">
              Hay notificaciones que requieren revisión. El historial de cada ticket muestra su estado.
            </p>
          )}
          <div className="mail-panel-footer">
            <div>
              <p>
                Los correos llevan el logo de Daybook y un enlace al portal. La conversación y los archivos permanecen
                protegidos.
              </p>
              <small>
                {status?.webhookConfigured
                  ? 'El seguimiento distingue los envíos aceptados de las entregas confirmadas. Una entrega no confirma que la persona haya leído el correo.'
                  : 'El seguimiento de entrega está pendiente de conexión. Los envíos antiguos permanecen sin confirmación.'}
              </small>
            </div>
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(() => request('/api/notifications/process', 'POST', {}), 'Cola de notificaciones revisada')
              }
            >
              <RefreshCw size={15} />
              Procesar pendientes
            </button>
          </div>
        </div>
      ) : (
        <div className="mail-panel-body">
          <p>
            Daybook no envía correos en este espacio. El equipo y los clientes siguen sus tickets dentro de Daybook, con
            los avisos de la campana.
          </p>
          <p>
            Las invitaciones y los enlaces para una nueva contraseña se comparten a mano desde Equipo y clientes, con el
            botón «Copiar enlace».
          </p>
        </div>
      )}
    </section>
  );
}
