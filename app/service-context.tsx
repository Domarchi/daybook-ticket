'use client';
import { formatDateTime } from '@/lib/date-format';
import { readDaybookJson } from '@/lib/browser-json';
import { statusLabelCoarse } from '@/lib/ticket-status';
import { domainResponseValidator } from '@/lib/domain-response';
import { currentWorkspaceId } from '@/lib/workspace-client';
import { workspaceHome } from '@/lib/workspace-model';
import { daybookFetch } from '@/lib/browser-request';
import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarClock,
  Check,
  FileText,
  History,
  LoaderCircle,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  X,
  Bell,
  ClipboardList,
} from 'lucide-react';
import type { CustomerCompany, Member } from '@/lib/types';
import type {
  ServiceResource,
  ServiceEntity,
  ServicePage,
  TicketServiceContext,
  ServiceReminder,
  ServiceReminderConfig,
} from '@/lib/service-context-model';
import { useDraftAttachments } from '@/hooks/use-draft-attachments';
import { getDraftOperations } from '@/lib/draft-operations';
import { AttachmentComposer, MessageAttachments } from './attachments';
import './service-context.css';
import { EmptyState, SkeletonList } from './estados';
import { ticketNumber } from '@/lib/ticket-number';

const LABELS: Record<ServiceResource, string> = {
  profiles: 'Ficha de empresa',
  sites: 'Sedes',
  assets: 'Equipos',
  services: 'Servicios',
  contracts: 'Contratos',
};
type Entry = ServiceEntity & Record<string, unknown>;
type Field = {
  name: string;
  label: string;
  type?: 'textarea' | 'date' | 'contact' | 'staff' | 'site' | 'services';
  required?: boolean;
};
const FIELDS: Record<ServiceResource, Field[]> = {
  profiles: [
    { name: 'legalName', label: 'Razón social' },
    { name: 'taxId', label: 'Identificación tributaria' },
    { name: 'industry', label: 'Actividad' },
    { name: 'website', label: 'Sitio HTTPS' },
    { name: 'primaryContactMemberId', label: 'Contacto responsable', type: 'contact' },
  ],
  sites: [
    { name: 'name', label: 'Nombre de la sede', required: true },
    { name: 'address', label: 'Dirección' },
    { name: 'primaryContactMemberId', label: 'Contacto responsable', type: 'contact' },
  ],
  assets: [
    { name: 'name', label: 'Nombre del equipo', required: true },
    { name: 'category', label: 'Tipo de equipo' },
    { name: 'vendor', label: 'Fabricante' },
    { name: 'model', label: 'Modelo' },
    { name: 'serial', label: 'Número de serie' },
    { name: 'siteId', label: 'Sede', type: 'site' },
    { name: 'assignedContactMemberId', label: 'Contacto usuario', type: 'contact' },
    { name: 'responsibleMemberId', label: 'Responsable del equipo Daybook', type: 'staff' },
    { name: 'warrantyUntil', label: 'Garantía hasta', type: 'date' },
  ],
  services: [
    { name: 'name', label: 'Nombre del servicio', required: true },
    { name: 'description', label: 'Descripción del servicio', type: 'textarea' },
    { name: 'responsibleMemberId', label: 'Responsable Daybook', type: 'staff' },
  ],
  contracts: [
    { name: 'name', label: 'Nombre del contrato', required: true },
    { name: 'reference', label: 'Referencia' },
    { name: 'provider', label: 'Proveedor' },
    { name: 'startsOn', label: 'Inicio de vigencia', type: 'date', required: true },
    { name: 'endsOn', label: 'Fin de vigencia', type: 'date', required: true },
    { name: 'renewalOn', label: 'Próxima renovación', type: 'date' },
    { name: 'responsibleMemberId', label: 'Responsable Daybook', type: 'staff' },
    { name: 'serviceIds', label: 'Servicios incluidos', type: 'services' },
  ],
};
async function api<T>(
  memberId: string,
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await daybookFetch(path, {
    method,
    cache: 'no-store',
    signal,
    headers: { 'X-Daybook-Member-Id': memberId, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return readDaybookJson(response, { mutation: method !== 'GET', validate: domainResponseValidator<T>(path, method) });
}
const day = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`))
    : 'Sin fecha';
function Feedback({ error }: { error: string }) {
  return error ? (
    <p className="service-context-error" role="alert">
      {error}
    </p>
  ) : null;
}
function PageButtons({
  previous,
  next,
  canPrevious,
  canNext,
  loading,
}: {
  previous: () => void;
  next: () => void;
  canPrevious: boolean;
  canNext: boolean;
  loading: boolean;
}) {
  return (
    <div className="service-context-pages">
      <button className="secondary" type="button" disabled={!canPrevious || loading} onClick={previous}>
        <ArrowLeft size={14} />
        Anterior
      </button>
      <button className="secondary" type="button" disabled={!canNext || loading} onClick={next}>
        Siguiente
        <ArrowRight size={14} />
      </button>
    </div>
  );
}

export function ServiceContextPanel({
  memberId,
  companies,
  members,
  administrator = true,
  initialCompanyId,
}: {
  memberId: string;
  companies: CustomerCompany[];
  members: Member[];
  administrator?: boolean;
  initialCompanyId?: string | null;
}) {
  const [companyId, setCompanyId] = useState(() =>
      companies.some(company => company.id === initialCompanyId) ? initialCompanyId! : companies[0]?.id || '',
    ),
    [resource, setResource] = useState<ServiceResource | 'reminders'>('profiles'),
    [q, setQ] = useState(''),
    [includeArchived, setIncludeArchived] = useState(false),
    [revision, setRevision] = useState(0),
    [editing, setEditing] = useState<Entry | null | undefined>(undefined),
    [history, setHistory] = useState<Entry | null>(null),
    [documents, setDocuments] = useState<Entry | null>(null);
  const [cursors, setCursors] = useState<(string | null)[]>([null]),
    [index, setIndex] = useState(0);
  const cursor = cursors[index],
    key = `${memberId}:${companyId}:${resource}:${q}:${includeArchived}:${cursor}:${revision}`;
  const [state, setState] = useState<{
    key: string;
    items: Entry[];
    nextCursor: string | null;
    loading: boolean;
    error: string;
  }>({ key: '', items: [], nextCursor: null, loading: true, error: '' });
  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        setState(previous => ({ ...previous, key, loading: true, error: '' }));
        try {
          const params = new URLSearchParams({
            resource,
            companyId,
            q,
            includeArchived: String(includeArchived),
            limit: '20',
          });
          if (cursor) params.set('cursor', cursor);
          const result = await api<ServicePage>(
            memberId,
            `/api/service-context?${params}`,
            'GET',
            undefined,
            controller.signal,
          );
          if (!controller.signal.aborted)
            setState({ key, items: result.items as Entry[], nextCursor: result.nextCursor, loading: false, error: '' });
        } catch (error) {
          if (!controller.signal.aborted)
            setState({
              key,
              items: [],
              nextCursor: null,
              loading: false,
              error: error instanceof Error ? error.message : 'No se pudo cargar.',
            });
        }
      },
      q ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [companyId, cursor, includeArchived, key, memberId, q, resource]);
  const current = state.key === key ? state : null,
    loading = !current || current.loading;
  const reset = () => {
    setCursors([null]);
    setIndex(0);
    setEditing(undefined);
    setHistory(null);
    setDocuments(null);
  };
  const changed = () => {
    setEditing(undefined);
    setRevision(value => value + 1);
  };
  return (
    <section className="service-context-panel panel">
      <header className="section-head">
        <div>
          <h2>
            <Building2 size={20} />
            Empresas y servicios
          </h2>
          <p>Contexto técnico y contratos, visibles únicamente para el equipo.</p>
        </div>
        <span className="service-context-private">
          <ShieldCheck size={14} />
          Acceso interno
        </span>
      </header>
      <div className="service-context-controls">
        <label>
          Empresa
          <select
            value={companyId}
            onChange={event => {
              setCompanyId(event.target.value);
              reset();
            }}
          >
            {companies.map(company => (
              <option key={company.id} value={company.id}>
                {company.name}
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" type="button" onClick={() => setRevision(value => value + 1)}>
          <RefreshCw size={15} />
          Actualizar
        </button>
      </div>
      {!companies.length ? (
        <EmptyState
          icon={<Building2 size={22} />}
          title="Sin empresas"
          text="Crea una empresa para registrar su contexto de servicio."
        />
      ) : (
        <>
          <nav className="service-context-tabs" aria-label="Contexto de la empresa">
            {(Object.keys(LABELS) as ServiceResource[]).map(tab => (
              <button
                type="button"
                key={tab}
                className={tab === resource ? 'selected' : ''}
                onClick={() => {
                  setResource(tab);
                  reset();
                }}
              >
                {LABELS[tab]}
              </button>
            ))}
            <button
              type="button"
              className={resource === 'reminders' ? 'selected' : ''}
              onClick={() => {
                setResource('reminders');
                reset();
              }}
            >
              <CalendarClock size={14} />
              Vencimientos
            </button>
          </nav>
          {resource === 'reminders' ? (
            <ServiceContextReminders
              key={`${memberId}:${companyId}`}
              memberId={memberId}
              companyId={companyId}
              administrator={administrator}
            />
          ) : (
            <>
              <div className="service-context-controls">
                <label className="service-context-search">
                  <Search size={15} />
                  <input
                    aria-label="Buscar registros de servicio"
                    placeholder="Buscar por nombre…"
                    value={q}
                    onChange={event => {
                      setQ(event.target.value);
                      reset();
                    }}
                  />
                </label>
                {resource !== 'profiles' && (
                  <label className="service-context-check">
                    <input
                      type="checkbox"
                      checked={includeArchived}
                      onChange={event => {
                        setIncludeArchived(event.target.checked);
                        reset();
                      }}
                    />
                    Incluir archivados
                  </label>
                )}
                {administrator && resource !== 'profiles' && (
                  <button className="primary" type="button" onClick={() => setEditing(null)}>
                    <Plus size={15} />
                    Añadir
                  </button>
                )}
              </div>
              <Feedback error={current?.error || ''} />
              {loading && <SkeletonList label="Cargando registros…" rows={2} lines={1} />}
              {!loading && !current?.items.length && (
                <EmptyState
                  icon={<ClipboardList size={22} />}
                  title="Sin registros"
                  text="No hay registros para esta empresa y estos filtros."
                />
              )}
              <div className="service-context-list">
                {!loading &&
                  current?.items.map(item => (
                    <article key={item.id}>
                      <header>
                        <div>
                          <span className="service-context-eyebrow">
                            {resource === 'profiles' ? 'Ficha de empresa' : LABELS[resource]}
                          </span>
                          <h3>
                            {String(
                              item.name ||
                                item.legalName ||
                                companies.find(c => c.id === companyId)?.name ||
                                'Ficha de empresa',
                            )}
                          </h3>
                        </div>
                        {Boolean(item.archived) && <span className="tag">Archivado</span>}
                      </header>
                      {resource === 'profiles' ? (
                        <dl>
                          <div>
                            <dt>Razón social</dt>
                            <dd>{String(item.legalName || 'Sin registrar')}</dd>
                          </div>
                          <div>
                            <dt>Identificación</dt>
                            <dd>{String(item.taxId || 'Sin registrar')}</dd>
                          </div>
                          <div>
                            <dt>Actividad</dt>
                            <dd>{String(item.industry || 'Sin registrar')}</dd>
                          </div>
                          <div>
                            <dt>Contacto</dt>
                            <dd>
                              {members.find(m => m.id === item.primaryContactMemberId)?.name || 'Sin responsable'}
                            </dd>
                          </div>
                          {Boolean(item.website) && (
                            <div>
                              <dt>Web</dt>
                              <dd>
                                <a href={String(item.website)} target="_blank" rel="noopener noreferrer">
                                  {String(item.website)}
                                </a>
                              </dd>
                            </div>
                          )}
                        </dl>
                      ) : resource === 'assets' ? (
                        <p>
                          {[item.category, item.vendor, item.model, item.serial].filter(Boolean).join(' · ')}
                          <br />
                          Garantía: {day(item.warrantyUntil)}
                        </p>
                      ) : resource === 'contracts' ? (
                        <p>
                          {String(item.reference || item.provider || 'Contrato de servicio')}
                          <br />
                          {day(item.startsOn)} — {day(item.endsOn)}
                          <br />
                          Renovación: {day(item.renewalOn || item.endsOn)}
                        </p>
                      ) : (
                        <p>{String(item.address || item.description || 'Sin descripción adicional')}</p>
                      )}
                      {Boolean(item.notes) && <p className="service-context-notes">{String(item.notes)}</p>}
                      <footer>
                        {administrator && (
                          <button type="button" className="text-button" onClick={() => setEditing(item)}>
                            Editar{Boolean(item.archived) ? ' o reactivar' : ''}
                          </button>
                        )}
                        {resource === 'assets' && (
                          <button type="button" className="text-button" onClick={() => setHistory(item)}>
                            <History size={14} />
                            Incidencias
                          </button>
                        )}
                        {resource === 'contracts' && (
                          <button type="button" className="text-button" onClick={() => setDocuments(item)}>
                            <FileText size={14} />
                            Documentos privados
                          </button>
                        )}
                      </footer>
                    </article>
                  ))}
              </div>
              <PageButtons
                loading={loading}
                canPrevious={index > 0}
                canNext={Boolean(current?.nextCursor)}
                previous={() => setIndex(value => Math.max(0, value - 1))}
                next={() => {
                  if (current?.nextCursor) {
                    setCursors(previous => [...previous.slice(0, index + 1), current.nextCursor]);
                    setIndex(value => value + 1);
                  }
                }}
              />
              {editing !== undefined && (
                <EntityForm
                  key={`${resource}:${editing?.id || 'new'}`}
                  memberId={memberId}
                  companyId={companyId}
                  resource={resource}
                  current={editing}
                  members={members}
                  onSaved={changed}
                  onCancel={() => setEditing(undefined)}
                />
              )}
              {history && (
                <AssetHistory key={history.id} memberId={memberId} asset={history} onClose={() => setHistory(null)} />
              )}
              {documents && (
                <section className="service-context-dialog">
                  <header>
                    <h3>Documentos de {String(documents.name)}</h3>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Cerrar documentos"
                      onClick={() => setDocuments(null)}
                    >
                      <X size={18} />
                    </button>
                  </header>
                  <ContractDocuments
                    key={documents.id}
                    memberId={memberId}
                    contractId={documents.id}
                    administrator={administrator && !documents.archived}
                  />
                </section>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
function EntityForm({
  memberId,
  companyId,
  resource,
  current,
  members,
  onSaved,
  onCancel,
}: {
  memberId: string;
  companyId: string;
  resource: ServiceResource;
  current: Entry | null;
  members: Member[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() =>
      Object.fromEntries(
        [...FIELDS[resource], { name: 'notes' }].map(field => [
          field.name,
          current?.[field.name] ?? (field.name === 'serviceIds' ? [] : field.name === 'category' ? 'Equipo' : ''),
        ]),
      ),
    ),
    [archived, setArchived] = useState(Boolean(current?.archived)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [lookups, setLookups] = useState<{ sites: Entry[]; services: Entry[] }>({ sites: [], services: [] });
  const sending = useRef(false),
    scope = `${memberId}:service-context:${resource}:${companyId}:new`;
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all(
      ['sites', 'services'].map(r =>
        api<ServicePage>(
          memberId,
          `/api/service-context?resource=${r}&companyId=${companyId}&limit=100&includeArchived=true`,
          'GET',
          undefined,
          controller.signal,
        ),
      ),
    )
      .then(([sites, services]) => {
        if (!controller.signal.aborted)
          setLookups({ sites: sites.items as Entry[], services: services.items as Entry[] });
      })
      .catch(reason => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'No se pudieron cargar las opciones.');
      });
    return () => controller.abort();
  }, [memberId, companyId]);
  const staff = members.filter(m => m.status === 'active' && m.role !== 'client' && m.hasAccount),
    contacts = members.filter(m => m.status === 'active' && m.role === 'client' && m.customerCompanyId === companyId);
  const change = (name: string, value: unknown) => setValues(previous => ({ ...previous, [name]: value }));
  return (
    <form
      className="service-context-dialog service-context-form"
      onSubmit={async event => {
        event.preventDefault();
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        setError('');
        try {
          const data: Record<string, unknown> = {
            companyId,
            ...values,
            ...(resource === 'profiles' ? {} : { archived }),
          };
          for (const field of FIELDS[resource])
            if (['contact', 'staff', 'site', 'date'].includes(field.type || '') && !data[field.name])
              data[field.name] = null;
          const operations = getDraftOperations();
          if (current)
            await api(memberId, `/api/service-context/${resource}/${current.id}`, 'PATCH', {
              ...data,
              expectedVersion: current.version,
            });
          else
            await api(memberId, '/api/service-context', 'POST', {
              resource,
              ...data,
              operationId: operations.forPayload(scope, data),
            });
          operations.clear(scope);
          onSaved();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'No se pudo guardar.');
        } finally {
          sending.current = false;
          setBusy(false);
        }
      }}
    >
      <header>
        <h3>
          {current ? 'Editar' : 'Añadir'} · {LABELS[resource]}
        </h3>
        <button className="icon-button" type="button" disabled={busy} aria-label="Cerrar formulario" onClick={onCancel}>
          <X size={18} />
        </button>
      </header>
      <Feedback error={error} />
      <fieldset disabled={busy}>
        <div className="service-context-form-grid">
          {FIELDS[resource].map(field => {
            const val = values[field.name];
            if (field.type === 'services')
              return (
                <fieldset key={field.name} className="service-context-full">
                  <legend>{field.label}</legend>
                  {!lookups.services.length && <p>No hay servicios registrados.</p>}
                  {lookups.services.map(service => (
                    <label className="service-context-check" key={service.id}>
                      <input
                        type="checkbox"
                        checked={(val as string[]).includes(service.id)}
                        onChange={event =>
                          change(
                            field.name,
                            event.target.checked
                              ? [...(val as string[]), service.id]
                              : (val as string[]).filter(id => id !== service.id),
                          )
                        }
                      />
                      {String(service.name)}
                      {Boolean(service.archived) && ' (archivado)'}
                    </label>
                  ))}
                </fieldset>
              );
            const options =
              field.type === 'contact'
                ? contacts.map(m => ({ id: m.id, name: m.name }))
                : field.type === 'staff'
                  ? staff.map(m => ({ id: m.id, name: m.name }))
                  : field.type === 'site'
                    ? lookups.sites.map(s => ({ id: s.id, name: String(s.name) }))
                    : null;
            return (
              <label key={field.name} className={field.type === 'textarea' ? 'service-context-full' : ''}>
                {field.label}
                {options ? (
                  <select value={String(val || '')} onChange={event => change(field.name, event.target.value || null)}>
                    <option value="">Sin asignar</option>
                    {Boolean(val) && !options.some(option => option.id === val) && (
                      <option value={String(val)}>Referencia anterior</option>
                    )}
                    {options.map(option => (
                      <option value={option.id} key={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                ) : field.type === 'textarea' ? (
                  <textarea
                    rows={3}
                    maxLength={5000}
                    value={String(val || '')}
                    onChange={event => change(field.name, event.target.value)}
                  />
                ) : (
                  <input
                    type={field.type === 'date' ? 'date' : 'text'}
                    required={field.required}
                    maxLength={field.type === 'date' ? undefined : field.name === 'website' ? 500 : 180}
                    value={String(val || '')}
                    onChange={event => change(field.name, event.target.value)}
                  />
                )}
              </label>
            );
          })}
          <label className="service-context-full">
            Notas internas
            <textarea
              rows={3}
              maxLength={5000}
              value={String(values.notes || '')}
              onChange={event => change('notes', event.target.value)}
            />
          </label>
        </div>
        {resource !== 'profiles' && current && (
          <label className="service-context-check">
            <input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />
            <Archive size={14} />
            Archivar conservando documentos e historial
          </label>
        )}
      </fieldset>
      <footer>
        <button className="secondary" type="button" disabled={busy} onClick={onCancel}>
          Cancelar
        </button>
        <button className="primary" disabled={busy}>
          {busy ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}Guardar
        </button>
      </footer>
      <small>Los datos y fechas de esta ficha no modifican los SLA de tickets existentes.</small>
    </form>
  );
}

function AssetHistory({ memberId, asset, onClose }: { memberId: string; asset: Entry; onClose: () => void }) {
  const [cursor, setCursor] = useState<string | null>(null),
    [state, setState] = useState<{
      items: { id: number; subject: string; status: string }[];
      nextCursor: string | null;
      error: string;
      loading: boolean;
    }>({ items: [], nextCursor: null, error: '', loading: true });
  useEffect(() => {
    const controller = new AbortController();
    void api<{ items: { id: number; subject: string; status: string }[]; nextCursor: string | null }>(
      memberId,
      `/api/service-context/assets/${asset.id}/tickets${cursor ? `?cursor=${cursor}` : ''}`,
      'GET',
      undefined,
      controller.signal,
    )
      .then(result => {
        if (!controller.signal.aborted) setState({ ...result, error: '', loading: false });
      })
      .catch(reason => {
        if (!controller.signal.aborted)
          setState({
            items: [],
            nextCursor: null,
            error: reason instanceof Error ? reason.message : 'No se pudo cargar.',
            loading: false,
          });
      });
    return () => controller.abort();
  }, [memberId, asset.id, cursor]);
  return (
    <section className="service-context-dialog">
      <header>
        <h3>Incidencias de {String(asset.name)}</h3>
        <button className="icon-button" type="button" aria-label="Cerrar historial" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <Feedback error={state.error} />
      {state.loading ? (
        <SkeletonList label="Cargando incidencias…" rows={2} lines={1} />
      ) : state.items.length ? (
        <ul>
          {state.items.map(ticket => (
            <li key={ticket.id}>
              <a href={workspaceHome(currentWorkspaceId(), ticket.id)}>
                {ticketNumber(ticket.id)} · {ticket.subject}
              </a>
              <small>{statusLabelCoarse(ticket.status)}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p>No hay tickets asociados a este equipo.</p>
      )}
      {state.nextCursor && (
        <button
          className="secondary"
          type="button"
          onClick={() => {
            setState(previous => ({ ...previous, loading: true }));
            setCursor(state.nextCursor);
          }}
        >
          Más incidencias
          <ArrowRight size={14} />
        </button>
      )}
    </section>
  );
}
export function ContractDocuments({
  memberId,
  contractId,
  administrator = true,
}: {
  memberId: string;
  contractId: string;
  administrator?: boolean;
}) {
  const [files, setFiles] = useState<import('@/lib/types').Attachment[]>([]),
    [revision, setRevision] = useState(0),
    [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void api<{ attachments: import('@/lib/types').Attachment[] }>(
      memberId,
      `/api/service-context/contracts/${contractId}/documents`,
      'GET',
      undefined,
      controller.signal,
    )
      .then(result => {
        if (!controller.signal.aborted) setFiles(result.attachments);
      })
      .catch(reason => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'No se pudieron cargar los documentos.');
      });
    return () => controller.abort();
  }, [memberId, contractId, revision]);
  return (
    <div className="service-context-documents">
      <Feedback error={error} />
      {files.length ? <MessageAttachments attachments={files} /> : <p>Sin documentos guardados.</p>}
      {administrator && (
        <ContractDocumentUpload
          memberId={memberId}
          contractId={contractId}
          onSaved={() => setRevision(value => value + 1)}
        />
      )}
      <small>Los documentos se conservan como archivos internos del contrato.</small>
    </div>
  );
}
function ContractDocumentUpload({
  memberId,
  contractId,
  onSaved,
}: {
  memberId: string;
  contractId: string;
  onSaved: () => void;
}) {
  const scope = `${memberId}:contract:${contractId}`,
    controls = useDraftAttachments(scope, 'contract', undefined, contractId),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const sending = useRef(false);
  return (
    <form
      onSubmit={async event => {
        event.preventDefault();
        if (sending.current || !controls.canSubmit || !controls.attachments.length) return;
        sending.current = true;
        setBusy(true);
        setError('');
        try {
          const payload = controls.payload(),
            operations = getDraftOperations();
          await api(memberId, `/api/service-context/contracts/${contractId}/documents`, 'POST', {
            ...payload,
            operationId: operations.forPayload(scope, payload),
          });
          controls.complete();
          operations.clear(scope);
          onSaved();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'No se pudieron guardar los documentos.');
        } finally {
          sending.current = false;
          setBusy(false);
        }
      }}
    >
      <Feedback error={error} />
      <AttachmentComposer controls={controls} disabled={busy} />
      <button className="primary" disabled={busy || !controls.canSubmit || !controls.attachments.length}>
        <Save size={15} />
        Guardar documentos
      </button>
    </form>
  );
}

function ServiceContextReminders({
  memberId,
  companyId,
  administrator,
}: {
  memberId: string;
  companyId: string;
  administrator: boolean;
}) {
  type Config = ServiceReminderConfig & { configured: boolean; health: Record<string, unknown> | null };
  const [state, setState] = useState<{
      config: Config | null;
      items: ServiceReminder[];
      nextCursor: string | null;
      error: string;
    }>({ config: null, items: [], nextCursor: null, error: '' }),
    [revision, setRevision] = useState(0),
    [cursor, setCursor] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<Config>(memberId, '/api/service-context?resource=config', 'GET', undefined, controller.signal),
      api<ServicePage<ServiceReminder>>(
        memberId,
        `/api/service-context?resource=reminders&companyId=${companyId}${cursor ? `&cursor=${cursor}` : ''}`,
        'GET',
        undefined,
        controller.signal,
      ),
    ])
      .then(([config, page]) => {
        if (!controller.signal.aborted) setState({ config, ...page, error: '' });
      })
      .catch(reason => {
        if (!controller.signal.aborted)
          setState(previous => ({
            ...previous,
            error: reason instanceof Error ? reason.message : 'No se pudieron consultar los avisos.',
          }));
      });
    return () => controller.abort();
  }, [memberId, companyId, cursor, revision]);
  return (
    <section className="service-context-reminders">
      <Feedback error={state.error} />
      {state.config ? (
        <>
          <div className="service-context-config">
            <CalendarClock size={22} />
            <div>
              <h3>Avisos de garantías y contratos</h3>
              <p>30 y 7 días antes, y al vencer. Se avisa al responsable activo o al equipo configurado.</p>
              <small>
                {state.config.configured
                  ? 'Programación disponible.'
                  : 'La programación automática todavía no está conectada.'}{' '}
                {state.config.health?.lastSucceededAt
                  ? `Última ejecución: ${formatDateTime(String(state.config.health.lastSucceededAt))}`
                  : ''}
              </small>
            </div>
            {administrator && (
              <button
                className="secondary"
                type="button"
                disabled={busy || (!state.config.configured && !state.config.enabled)}
                onClick={async () => {
                  if (!state.config) return;
                  setBusy(true);
                  try {
                    await api(memberId, '/api/service-context/config/current', 'PATCH', {
                      enabled: !state.config.enabled,
                      expectedVersion: state.config.version,
                    });
                    setRevision(value => value + 1);
                  } catch (reason) {
                    setState(previous => ({
                      ...previous,
                      error: reason instanceof Error ? reason.message : 'No se pudo cambiar.',
                    }));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {state.config.enabled ? 'Pausar avisos' : 'Activar avisos'}
              </button>
            )}
          </div>
          <p>No se generan avisos de etapas anteriores a la activación o al cambio de fecha.</p>
        </>
      ) : (
        <SkeletonList label="Consultando programación…" rows={1} lines={2} />
      )}
      {!state.items.length ? (
        <EmptyState icon={<Bell size={22} />} title="Sin avisos" text="No tienes avisos para esta empresa." />
      ) : (
        <ul>
          {state.items.map(item => (
            <li key={item.id}>
              <CalendarClock size={18} />
              <div>
                <strong>{item.entityName}</strong>
                <p>
                  {item.entityKind === 'asset' ? 'Garantía' : 'Contrato'} · {day(item.dateValue)} ·{' '}
                  {item.stage === 0 ? 'Vencido' : `${item.stage} días antes`}
                </p>
              </div>
              {item.readAt ? (
                <span className="service-context-private">
                  <Check size={14} />
                  Leído
                </span>
              ) : (
                <button
                  className="text-button"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api(memberId, `/api/service-context/reminders/${item.id}`, 'PATCH', { read: true });
                      setRevision(value => value + 1);
                    } catch (reason) {
                      setState(previous => ({
                        ...previous,
                        error: reason instanceof Error ? reason.message : 'No se pudo marcar.',
                      }));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Marcar leído
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {state.nextCursor && (
        <button className="secondary" type="button" onClick={() => setCursor(state.nextCursor)}>
          Más avisos
        </button>
      )}
    </section>
  );
}

export function TicketServiceContextPanel({
  memberId,
  ticketId,
  companyId,
}: {
  memberId: string;
  ticketId: number;
  companyId: string | null;
}) {
  const [q, setQ] = useState(''),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [selection, setSelection] = useState<{ scope: string; assets: string[]; contracts: string[] } | null>(null);
  const sending = useRef(false);
  const selectionScope = `${memberId}:${ticketId}:${companyId}`;
  const key = `${memberId}:${ticketId}:${companyId}:${q}:${revision}`;
  const [state, setState] = useState<{
    key: string;
    context: TicketServiceContext | null;
    assets: Entry[];
    contracts: Entry[];
    error: string;
  }>({ key: '', context: null, assets: [], contracts: [], error: '' });
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const [context, [assets, contracts]] = await Promise.all([
            api<TicketServiceContext>(
              memberId,
              `/api/tickets/${ticketId}/service-context`,
              'GET',
              undefined,
              controller.signal,
            ),
            companyId
              ? Promise.all(
                  ['assets', 'contracts'].map(resource =>
                    api<ServicePage>(
                      memberId,
                      `/api/service-context?resource=${resource}&companyId=${companyId}&q=${encodeURIComponent(q)}&limit=50`,
                      'GET',
                      undefined,
                      controller.signal,
                    ),
                  ),
                )
              : Promise.resolve([{ items: [] }, { items: [] }]),
          ]);
          if (!controller.signal.aborted)
            setState({
              key,
              context,
              assets: assets.items as Entry[],
              contracts: contracts.items as Entry[],
              error: '',
            });
        } catch (reason) {
          if (!controller.signal.aborted)
            setState({
              key,
              context: null,
              assets: [],
              contracts: [],
              error: reason instanceof Error ? reason.message : 'No se pudo cargar el contexto.',
            });
        }
      },
      q ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memberId, ticketId, companyId, q, key]);
  const current = state.key === key ? state : null,
    selected =
      selection?.scope === selectionScope
        ? selection
        : {
            scope: selectionScope,
            assets: current?.context?.assetIds || [],
            contracts: current?.context?.contractIds || [],
          };
  const options = (kind: 'assets' | 'contracts') => [
    ...new Map([...(current?.[kind] || []), ...(current?.context?.[kind] || [])].map(item => [item.id, item])).values(),
  ];
  return (
    <section className="service-context-panel service-context-ticket panel">
      <header className="section-head">
        <h2>
          <Monitor size={18} />
          Equipos y contratos asociados
        </h2>
        <span className="service-context-private">
          <ShieldCheck size={14} />
          Solo equipo
        </span>
      </header>
      <Feedback error={current?.error || ''} />
      {!companyId ? (
        <EmptyState
          icon={<Building2 size={22} />}
          title="Ticket sin empresa"
          text="Asocia el ticket a una empresa para vincular sus equipos y contratos."
        />
      ) : (
        <>
          <label className="service-context-search">
            <Search size={15} />
            <input
              value={q}
              aria-label="Buscar equipos o contratos de la empresa"
              placeholder="Buscar equipos o contratos…"
              onChange={event => setQ(event.target.value)}
            />
          </label>
          {!current?.context ? (
            <SkeletonList label="Cargando contexto…" rows={2} lines={1} />
          ) : (
            <form
              onSubmit={async event => {
                event.preventDefault();
                if (sending.current) return;
                sending.current = true;
                setBusy(true);
                try {
                  const updated = await api<TicketServiceContext>(
                    memberId,
                    `/api/tickets/${ticketId}/service-context`,
                    'PUT',
                    {
                      expectedVersion: current.context!.version,
                      assetIds: selected.assets,
                      contractIds: selected.contracts,
                    },
                  );
                  setState(previous => ({ ...previous, context: updated }));
                  setSelection(null);
                  setRevision(value => value + 1);
                } catch (reason) {
                  setState(previous => ({
                    ...previous,
                    error: reason instanceof Error ? reason.message : 'No se pudieron guardar los vínculos.',
                  }));
                } finally {
                  sending.current = false;
                  setBusy(false);
                }
              }}
            >
              <div className="service-context-link-grid">
                {(['assets', 'contracts'] as const).map(kind => (
                  <fieldset key={kind} disabled={busy}>
                    <legend>{kind === 'assets' ? 'Equipos' : 'Contratos'}</legend>
                    {!options(kind).length && <p>Sin resultados.</p>}
                    {options(kind).map(item => (
                      <label className="service-context-check" key={item.id}>
                        <input
                          type="checkbox"
                          checked={selected[kind].includes(item.id)}
                          onChange={event =>
                            setSelection({
                              ...selected,
                              [kind]: event.target.checked
                                ? [...selected[kind], item.id]
                                : selected[kind].filter(id => id !== item.id),
                            })
                          }
                        />
                        {String(item.name)}
                        {Boolean(item.archived) && ' (archivado)'}
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
              <footer>
                <small>Vincular contexto no cambia responsables, estados ni plazos del ticket.</small>
                <button
                  className="primary"
                  disabled={busy || selected.assets.length > 20 || selected.contracts.length > 20}
                >
                  <Save size={15} />
                  Guardar vínculos
                </button>
              </footer>
            </form>
          )}
        </>
      )}
    </section>
  );
}
