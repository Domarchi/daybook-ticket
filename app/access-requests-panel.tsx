'use client';
import { useEffect, useState } from 'react';
import { ClipboardList, Copy, KeyRound, MessageCircle } from 'lucide-react';
import { daybookFetch } from '@/lib/browser-request';
import {
  ACCESS_REQUEST_LABELS,
  DECIDABLE_STATUSES,
  INTAKE_MODES,
  INTAKE_MODE_LABELS,
  WORK_TYPE_LABELS,
  type AccessRequestStatus,
  type IntakeMode,
} from '@/lib/access-request-model';
import type { AccessRequestRow, DecisionResult, IntakeOverview } from '@/lib/access-requests';
import type { CustomerCompany } from '@/lib/types';
import './member-import.css';
import './access-requests-panel.css';

type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Listing = { intake: IntakeOverview; requests: AccessRequestRow[] };
type Failure = { message: string; redirectTo?: string };
type Filter = 'pending' | 'approved' | 'invited' | 'not_ticket' | 'all';
type Draft = { email: string; companyId: string };

const FILTERS: { id: Filter; label: string; statuses: AccessRequestStatus[] | null }[] = [
  { id: 'pending', label: 'Por decidir', statuses: ['pending'] },
  { id: 'approved', label: 'Aprobadas', statuses: ['approved'] },
  { id: 'invited', label: 'Invitadas', statuses: ['invited', 'already_member'] },
  { id: 'not_ticket', label: 'No usan Ticket', statuses: ['not_ticket'] },
  { id: 'all', label: 'Todas', statuses: null },
];
const MODE_HELP: Record<IntakeMode, string> = {
  off: 'Daybook no recibe respuestas del formulario.',
  on: 'Cada respuesta queda aquí hasta que decidas si la persona usa Ticket. Nadie recibe acceso sin tu decisión.',
};
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-CL', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  const response = await daybookFetch(path, {
    method,
    cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const result: Record<string, unknown> = await response.json().catch(() => ({}));
  if (!response.ok)
    throw {
      message: typeof result.error === 'string' ? result.error : 'No se pudo completar la operación.',
      redirectTo: typeof result.redirectTo === 'string' ? result.redirectTo : undefined,
    } satisfies Failure;
  return result as T;
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function decisionMessage(result: DecisionResult) {
  const parts = [];
  if (result.invitation) parts.push(`Invitación creada para ${result.invitation.name}`);
  if (result.approved)
    parts.push(
      `${result.approved} ${result.approved === 1 ? 'aprobada' : 'aprobadas'}: el formulario les escribirá en la próxima hora`,
    );
  if (result.notTicket) parts.push(`${result.notTicket} sin Ticket`);
  if (result.alreadyMember) parts.push(`${result.alreadyMember} ya tenían cuenta`);
  return parts.join('. ') || 'Sin cambios';
}

/**
 * «Registro por formulario» (migration 0020): the worker registration form sends each answer here, and the
 * administrator decides who uses Daybook Ticket (not everyone does). Approved answers with an email are written to by
 * the form script from the administrator's Gmail; for someone without one, an email typed here invites at once and the
 * link goes by WhatsApp.
 */
export function AccessRequestsPanel({
  companies,
  busy,
  run,
}: {
  companies: CustomerCompany[];
  busy: boolean;
  run: Run;
}) {
  const [reload, setReload] = useState(0);
  const [listing, setListing] = useState<{ data: Listing | null; error: string }>({ data: null, error: '' });
  const [filter, setFilter] = useState<Filter>('pending');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [working, setWorking] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState(false);
  const [invited, setInvited] = useState<DecisionResult['invitation']>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState('');
  // Off, never connected and with no answers, the whole tool is folded into one line until someone opens it.
  const [unfolded, setUnfolded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    daybookFetch('/api/members/access-requests', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const body = (await response.json().catch(() => ({}))) as Listing & { error?: string };
        if (!response.ok) throw new Error(body.error || 'No se pudo cargar el registro por formulario.');
        setListing({ data: body, error: '' });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setListing(previous => ({ ...previous, error: error.message }));
      });
    return () => controller.abort();
  }, [reload]);

  const act = async (work: () => Promise<string>) => {
    setWorking(true);
    setFailure(null);
    try {
      const message = await work();
      setReload(value => value + 1);
      await run(async () => undefined, message);
    } catch (error) {
      setFailure(
        error && typeof error === 'object' && 'message' in error
          ? (error as Failure)
          : { message: 'No se pudo completar la operación. Revisa tu conexión.' },
      );
    } finally {
      setWorking(false);
      setConfirmKey(false);
    }
  };
  const setMode = (mode: IntakeMode) =>
    act(async () => {
      await call('/api/members/access-requests', 'POST', { mode });
      return `Registro por formulario: ${INTAKE_MODE_LABELS[mode]}`;
    });
  const rotateKey = () =>
    act(async () => {
      const result = await call<{ key: string | null }>('/api/members/access-requests', 'POST', { rotateKey: true });
      setNewKey(result.key);
      return 'Clave del formulario creada';
    });
  const draftOf = (row: AccessRequestRow): Draft => drafts[row.id] ?? { email: '', companyId: row.companyId ?? '' };
  const decide = (decision: 'ticket' | 'not_ticket', rows: AccessRequestRow[]) =>
    act(async () => {
      const result = await call<DecisionResult>('/api/members/access-requests/decisions', 'POST', {
        decision,
        items: rows.map(row => {
          const draft = draftOf(row);
          return {
            id: row.id,
            companyId: decision === 'ticket' ? draft.companyId || null : null,
            email: decision === 'ticket' && !row.email ? draft.email.trim() || null : null,
          };
        }),
      });
      if (result.invitation) setInvited(result.invitation);
      setSelected(new Set());
      return decisionMessage(result);
    });
  const copyText = async (label: string, text: string) => {
    if (await copy(text)) setCopied(label);
  };

  const data = listing.data;
  const disabled = busy || working;
  if (!data)
    return listing.error ? (
      <section className="panel member-import access-requests" aria-labelledby="access-requests-title">
        <h2 id="access-requests-title">Registro por formulario</h2>
        <p role="alert" className="member-import-error">
          {listing.error}
        </p>
      </section>
    ) : null;

  const { intake, requests } = data;
  if (intake.mode === 'off' && !intake.connected && !requests.length && !unfolded && !newKey)
    return (
      <section className="panel access-requests-folded" aria-labelledby="access-requests-title">
        <div>
          <h2 id="access-requests-title">Registro por formulario</h2>
          <p>Apagado. Las personas todavía no pueden pedir acceso con un formulario.</p>
        </div>
        <button type="button" className="secondary" aria-expanded={false} onClick={() => setUnfolded(true)}>
          <ClipboardList size={16} aria-hidden="true" />
          Configurar
        </button>
      </section>
    );
  const counts = Object.fromEntries(
    FILTERS.map(item => [
      item.id,
      item.statuses ? requests.filter(row => item.statuses!.includes(row.status)).length : requests.length,
    ]),
  ) as Record<Filter, number>;
  const shown = requests.filter(row => {
    const statuses = FILTERS.find(item => item.id === filter)!.statuses;
    return !statuses || statuses.includes(row.status);
  });
  const decidable = (row: AccessRequestRow) => DECIDABLE_STATUSES.includes(row.status);
  const readyForTicket = (row: AccessRequestRow) => Boolean(row.email && draftOf(row).companyId);
  const chosen = shown.filter(row => selected.has(row.id) && decidable(row));
  const chosenReady = chosen.filter(readyForTicket);
  const toggle = (id: string, on: boolean) =>
    setSelected(previous => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <section className="panel member-import access-requests" aria-labelledby="access-requests-title">
      <div className="section-head">
        <h2 id="access-requests-title">Registro por formulario</h2>
        <ClipboardList size={18} aria-hidden="true" />
      </div>

      <fieldset className="access-requests-mode" disabled={disabled}>
        <legend>Estado</legend>
        {INTAKE_MODES.map(mode => (
          <label key={mode} className={intake.mode === mode ? 'is-current' : undefined}>
            <input
              type="radio"
              name="access-requests-mode"
              checked={intake.mode === mode}
              onChange={() => void setMode(mode)}
            />
            {INTAKE_MODE_LABELS[mode]}
          </label>
        ))}
      </fieldset>
      <p className="member-import-note">{MODE_HELP[intake.mode]}</p>

      <div className="access-requests-key">
        <KeyRound size={16} aria-hidden="true" />
        {intake.connected ? (
          <span>
            Clave del formulario terminada en <strong>{intake.keyHint}</strong>
            {intake.keyCreatedAt ? `, creada el ${dateTime(intake.keyCreatedAt)}` : ''}
            {intake.connectedByName ? `. Las invitaciones salen a nombre de ${intake.connectedByName}.` : '.'}
          </span>
        ) : (
          <span>El formulario aún no tiene clave. Genérala y pégala en el script del formulario.</span>
        )}
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={() => (intake.connected ? setConfirmKey(true) : void rotateKey())}
        >
          {intake.connected ? 'Cambiar clave' : 'Generar clave'}
        </button>
      </div>
      {confirmKey && (
        <div className="member-import-warning" role="alertdialog" aria-label="Cambiar la clave del formulario">
          <p>La clave actual deja de funcionar al instante. Tendrás que pegar la nueva en el script del formulario.</p>
          <div className="member-import-actions">
            <button type="button" className="primary" disabled={disabled} onClick={() => void rotateKey()}>
              Cambiar clave
            </button>
            <button type="button" className="secondary" onClick={() => setConfirmKey(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      {newKey && (
        <div className="member-import-result" role="status">
          <p className="member-import-done">
            Clave nueva. Cópiala ahora en «Propiedades del script» como DAYBOOK_KEY: no se vuelve a mostrar.
          </p>
          <div className="access-link-field">
            <input readOnly value={newKey} aria-label="Clave del formulario" onFocus={event => event.target.select()} />
            <button type="button" className="secondary" onClick={() => void copyText('key', newKey)}>
              <Copy size={16} aria-hidden="true" /> {copied === 'key' ? 'Copiada' : 'Copiar'}
            </button>
            <button type="button" className="secondary" onClick={() => setNewKey(null)}>
              Listo
            </button>
          </div>
        </div>
      )}

      {invited && (
        <div className="member-import-result access-requests-invited" role="status">
          <p className="member-import-done">
            Invitación para {invited.name} ({invited.email}). El enlace se muestra solo esta vez.
            {invited.phone ? ` Celular: ${invited.phone}.` : ''}
          </p>
          <div className="access-link-field">
            <input
              readOnly
              value={invited.url}
              aria-label="Enlace de invitación"
              onFocus={event => event.target.select()}
            />
            <button type="button" className="secondary" onClick={() => void copyText('link', invited.url)}>
              <Copy size={16} aria-hidden="true" /> {copied === 'link' ? 'Copiado' : 'Copiar enlace'}
            </button>
            <button type="button" className="secondary" onClick={() => void copyText('message', invited.message)}>
              <MessageCircle size={16} aria-hidden="true" />{' '}
              {copied === 'message' ? 'Copiado' : 'Copiar mensaje para WhatsApp'}
            </button>
            <button type="button" className="secondary" onClick={() => setInvited(null)}>
              Listo
            </button>
          </div>
        </div>
      )}

      {failure && (
        <p role="alert" className="member-import-error">
          {failure.message}
          {failure.redirectTo && (
            <>
              {' '}
              <a href={failure.redirectTo}>Verificar mi identidad</a>
            </>
          )}
        </p>
      )}

      <div className="access-requests-filters" role="group" aria-label="Filtrar solicitudes">
        {FILTERS.map(item => (
          <button
            key={item.id}
            type="button"
            className={filter === item.id ? 'primary' : 'secondary'}
            aria-pressed={filter === item.id}
            onClick={() => {
              setFilter(item.id);
              setSelected(new Set());
            }}
          >
            {item.label} ({counts[item.id]})
          </button>
        ))}
      </div>

      {chosen.length > 0 && (
        <div className="access-requests-bulk" role="group" aria-label="Decidir las seleccionadas">
          <span>{chosen.length} seleccionadas</span>
          <button
            type="button"
            className="primary"
            disabled={disabled || !chosenReady.length}
            onClick={() => void decide('ticket', chosenReady)}
          >
            Dar acceso a Ticket ({chosenReady.length})
          </button>
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => void decide('not_ticket', chosen)}
          >
            No usan Ticket ({chosen.length})
          </button>
          {chosenReady.length < chosen.length && (
            <small>Las que no tienen correo o empresa se deciden de a una, en su fila.</small>
          )}
        </div>
      )}

      {shown.length ? (
        <div className="member-import-table-wrap">
          <table className="member-import-table">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Seleccionar</span>
                </th>
                <th scope="col">Persona</th>
                <th scope="col">Contacto</th>
                <th scope="col">Empresa u obra</th>
                <th scope="col">Estado</th>
                <th scope="col">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(row => {
                const open = decidable(row);
                const draft = draftOf(row);
                const setDraft = (patch: Partial<Draft>) =>
                  setDrafts(previous => ({ ...previous, [row.id]: { ...draft, ...patch } }));
                const ready = Boolean((row.email || draft.email.trim()) && draft.companyId);
                const company = companies.find(item => item.id === (open ? draft.companyId : row.companyId));
                return (
                  <tr key={row.id}>
                    <td>
                      {open && (
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar a ${row.name}`}
                          checked={selected.has(row.id)}
                          onChange={event => toggle(row.id, event.target.checked)}
                        />
                      )}
                    </td>
                    <td>
                      {row.name}
                      <small>
                        {[row.jobTitle, row.workType ? WORK_TYPE_LABELS[row.workType] : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      <small>Llegó el {dateTime(row.createdAt)}</small>
                    </td>
                    <td>
                      {row.email ? (
                        row.email
                      ) : open ? (
                        <input
                          type="email"
                          aria-label={`Correo de ${row.name}`}
                          placeholder="Sin Gmail: escribe un correo"
                          value={draft.email}
                          onChange={event => setDraft({ email: event.target.value })}
                        />
                      ) : (
                        <span className="member-import-ok">Sin correo</span>
                      )}
                      {row.phone && <small>{row.phone}</small>}
                    </td>
                    <td>
                      {open ? (
                        <select
                          aria-label={`Empresa de ${row.name}`}
                          value={draft.companyId}
                          onChange={event => setDraft({ companyId: event.target.value })}
                        >
                          <option value="">Elige la empresa</option>
                          {companies.map(item => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        company?.name
                      )}
                      {row.companyName && company?.name !== row.companyName && (
                        <small>Escribió: {row.companyName}</small>
                      )}
                    </td>
                    <td>
                      {ACCESS_REQUEST_LABELS[row.status]}
                      {row.decidedByName && <small>Por {row.decidedByName}</small>}
                    </td>
                    <td>
                      {open && (
                        <div className="access-requests-row-actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={disabled || !ready}
                            onClick={() => void decide('ticket', [row])}
                          >
                            {row.email ? 'Dar acceso a Ticket' : 'Invitar y copiar enlace'}
                          </button>
                          {row.status === 'pending' && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={disabled}
                              onClick={() => void decide('not_ticket', [row])}
                            >
                              No usa Ticket
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="member-import-note">
          {requests.length ? 'No hay solicitudes en este filtro.' : 'Todavía no llegan respuestas del formulario.'}
        </p>
      )}
    </section>
  );
}
