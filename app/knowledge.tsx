'use client';
import { formatDate } from '@/lib/date-format';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  FileText,
  History,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { CustomerCompany } from '@/lib/types';
import type { KnowledgeArticle, KnowledgeDetail, KnowledgePage, KnowledgeRevision } from '@/lib/knowledge-model';
import { knowledgeRequest } from '@/lib/knowledge-request';
export { knowledgeRequest } from '@/lib/knowledge-request';
import { getDraftOperations } from '@/lib/draft-operations';
import { KnowledgeDraftStore, type KnowledgeDraft } from '@/lib/knowledge-drafts';
import './knowledge-reports.css';
import { EmptyState, SkeletonList } from './estados';

const STATES = { draft: 'Borrador', review: 'En revisión', approved: 'Aprobado', changes: 'Con cambios solicitados' };
function Feedback({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="kr-error">
      {error}
    </p>
  ) : null;
}

export function KnowledgePanel({
  memberId,
  companies = [],
  staff = false,
  administrator = false,
}: {
  memberId: string;
  companies?: CustomerCompany[];
  staff?: boolean;
  administrator?: boolean;
}) {
  const returnFocus = useRef<HTMLButtonElement>(null);
  const [q, setQ] = useState(''),
    [category, setCategory] = useState(''),
    [state, setFilter] = useState('all'),
    [archived, setArchived] = useState(false),
    [revision, setRevision] = useState(0),
    [selected, setSelected] = useState<number | null>(null),
    [creating, setCreating] = useState(false),
    [cursors, setCursors] = useState<(number | null)[]>([null]),
    [index, setIndex] = useState(0);
  const key = `${memberId}:${staff}:${administrator}:${q}:${category}:${state}:${archived}:${cursors[index]}:${revision}`;
  const [page, setPage] = useState<KnowledgePage & { key: string; error: string }>({
    key: '',
    items: [],
    nextCursor: null,
    error: '',
  });
  useEffect(() => {
    const controller = new AbortController(),
      timer = setTimeout(
        () => {
          const params = new URLSearchParams({ q, category, state, includeArchived: String(staff && archived) });
          if (cursors[index]) params.set('cursor', String(cursors[index]));
          void knowledgeRequest<KnowledgePage>(
            memberId,
            `/api/knowledge?${params}`,
            'GET',
            undefined,
            controller.signal,
          )
            .then(result => {
              if (!controller.signal.aborted) setPage({ ...result, key, error: '' });
            })
            .catch(error => {
              if (!controller.signal.aborted)
                setPage({
                  key,
                  items: [],
                  nextCursor: null,
                  error: error instanceof Error ? error.message : 'No se pudo cargar la biblioteca.',
                });
            });
        },
        q ? 250 : 0,
      );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memberId, key, q, category, state, archived, staff, cursors, index]);
  const current = page.key === key ? page : null,
    reset = () => {
      setCursors([null]);
      setIndex(0);
    },
    changed = () => setRevision(value => value + 1);
  return (
    <section className="kr-panel panel">
      <header className="section-head">
        <div>
          <h2>
            <BookOpen size={20} />
            Conocimiento
          </h2>
          {!staff && <p>Guías y soluciones compartidas con tu empresa.</p>}
        </div>
        {staff && (
          <span className="kr-private">
            <ShieldCheck size={14} />
            Biblioteca interna
          </span>
        )}
      </header>
      <div className="kr-controls">
        <label className="kr-search">
          <Search size={15} />
          <input
            aria-label="Buscar artículos"
            value={q}
            maxLength={160}
            placeholder="Buscar una solución…"
            onChange={event => {
              setQ(event.target.value);
              reset();
            }}
          />
        </label>
        <label>
          Categoría
          <input
            value={category}
            maxLength={100}
            placeholder="Todas"
            onChange={event => {
              setCategory(event.target.value);
              reset();
            }}
          />
        </label>
        {staff && (
          <>
            <label>
              Estado
              <select
                value={state}
                onChange={event => {
                  setFilter(event.target.value);
                  reset();
                }}
              >
                <option value="all">Todos</option>
                {Object.entries(STATES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="kr-check">
              <input
                type="checkbox"
                checked={archived}
                onChange={event => {
                  setArchived(event.target.checked);
                  reset();
                }}
              />
              Archivados
            </label>
            <button className="primary" type="button" onClick={() => setCreating(true)}>
              <Plus size={15} />
              Crear artículo
            </button>
          </>
        )}
        <button className="secondary" type="button" aria-label="Actualizar biblioteca" onClick={changed}>
          <RefreshCw size={15} />
        </button>
      </div>
      <Feedback error={current?.error || ''} />
      {!current ? (
        <SkeletonList label="Buscando soluciones…" rows={2} lines={1} />
      ) : !current.items.length ? (
        <EmptyState icon={<BookOpen size={22} />} title="Sin artículos" text="No hay artículos para esta búsqueda." />
      ) : (
        <div className="kr-cards">
          {current.items.map(article => (
            <article key={article.id}>
              <span className="kr-eyebrow">{article.category}</span>
              <h3>{article.title}</h3>
              {staff && (
                <span className="kr-badge">
                  {article.archived ? 'Archivado' : STATES[article.reviewState]}
                  {article.published ? ' · Versión aprobada compartida' : ''}
                </span>
              )}
              <p className="kr-excerpt">{article.body}</p>
              <button
                className="kr-link"
                type="button"
                aria-expanded={selected === article.id}
                onClick={event => {
                  returnFocus.current = event.currentTarget;
                  setSelected(article.id);
                }}
              >
                Leer artículo
                <ArrowRight size={14} />
              </button>
            </article>
          ))}
        </div>
      )}
      <div className="kr-pages">
        <button
          className="secondary"
          type="button"
          disabled={!index || !current}
          onClick={() => setIndex(value => value - 1)}
        >
          <ArrowLeft size={14} />
          Anterior
        </button>
        <button
          className="secondary"
          type="button"
          disabled={!current?.nextCursor}
          onClick={() => {
            if (current?.nextCursor) {
              setCursors(values => [...values.slice(0, index + 1), current.nextCursor]);
              setIndex(value => value + 1);
            }
          }}
        >
          Siguiente
          <ArrowRight size={14} />
        </button>
      </div>
      {creating && staff && (
        <KnowledgeEditor
          key={`${memberId}:new`}
          memberId={memberId}
          article={null}
          onCancel={() => setCreating(false)}
          onSaved={article => {
            setCreating(false);
            setSelected(article.id);
            changed();
          }}
        />
      )}
      {selected !== null && (
        <KnowledgeReader
          key={`${memberId}:${selected}`}
          memberId={memberId}
          articleId={selected}
          companies={companies}
          staff={staff}
          administrator={administrator}
          onClose={() => {
            setSelected(null);
            returnFocus.current?.focus();
          }}
          onChanged={changed}
        />
      )}
    </section>
  );
}
let drafts: KnowledgeDraftStore | undefined;
function draftStore() {
  if (typeof window === 'undefined') return new KnowledgeDraftStore(null);
  if (!drafts) {
    let storage: Storage | null = null;
    try {
      storage = window.sessionStorage;
    } catch {
      /* Local persistence is optional. */
    }
    drafts = new KnowledgeDraftStore(storage);
  }
  return drafts;
}
function KnowledgeEditor({
  memberId,
  article,
  onSaved,
  onCancel,
}: {
  memberId: string;
  article: KnowledgeArticle | null;
  onSaved: (article: KnowledgeArticle) => void;
  onCancel: () => void;
}) {
  const [store] = useState(draftStore),
    fallback: KnowledgeDraft = {
      baseVersion: article?.version || 0,
      title: article?.title || '',
      category: article?.category || 'General',
      body: article?.body || '',
      changeNote: '',
    },
    [values, setValues] = useState(() => store.read(memberId, article?.id || 0, fallback)),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    sending = useRef(false);
  const editorRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    editorRef.current?.scrollIntoView({ block: 'start' });
    editorRef.current?.querySelector('input')?.focus({ preventScroll: true });
  }, []);
  const change = (field: keyof KnowledgeDraft, value: string) =>
    setValues(previous => store.write(memberId, article?.id || 0, { ...previous, [field]: value }));
  return (
    <form
      ref={editorRef}
      className="kr-dialog kr-editor"
      onSubmit={async event => {
        event.preventDefault();
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        setError('');
        try {
          const { baseVersion, ...content } = values,
            scope = `${memberId}:knowledge:${article?.id || 'new'}`,
            operations = getDraftOperations(),
            result = await knowledgeRequest<{ article: KnowledgeArticle }>(
              memberId,
              article ? `/api/knowledge/${article.id}` : '/api/knowledge',
              article ? 'PATCH' : 'POST',
              article
                ? { ...content, expectedVersion: baseVersion }
                : { ...content, operationId: operations.forPayload(scope, content) },
            );
          store.clear(memberId, article?.id || 0);
          operations.clear(scope);
          onSaved(result.article);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'No se pudo guardar el artículo.');
        } finally {
          sending.current = false;
          setBusy(false);
        }
      }}
    >
      <header>
        <h3>
          <FileText size={18} />
          {article ? 'Editar borrador' : 'Nuevo artículo'}
        </h3>
        <button className="icon-button" type="button" disabled={busy} aria-label="Cerrar editor" onClick={onCancel}>
          <X size={18} />
        </button>
      </header>
      <Feedback error={error} />
      {article && values.baseVersion !== article.version && (
        <p className="kr-notice">
          Conservamos tu borrador de una versión anterior. Guardar detectará el conflicto. Puedes copiarlo o{' '}
          <button
            type="button"
            className="kr-link"
            onClick={() => {
              store.clear(memberId, article.id);
              setValues(fallback);
            }}
          >
            usar el contenido actual
          </button>
          .
        </p>
      )}
      <fieldset disabled={busy}>
        <div className="kr-form-grid">
          <label>
            Título
            <input
              required
              maxLength={180}
              value={values.title}
              onChange={event => change('title', event.target.value)}
            />
          </label>
          <label>
            Categoría
            <input
              required
              maxLength={100}
              value={values.category}
              onChange={event => change('category', event.target.value)}
            />
          </label>
          <label className="kr-full">
            Solución
            <textarea
              required
              rows={12}
              maxLength={40000}
              value={values.body}
              onChange={event => change('body', event.target.value)}
            />
          </label>
          <label className="kr-full">
            Qué cambió
            <input
              maxLength={1000}
              value={values.changeNote}
              onChange={event => change('changeNote', event.target.value)}
            />
          </label>
        </div>
      </fieldset>
      <p>
        Guardar crea un borrador interno. La versión compartida con clientes se conserva hasta aprobar y publicar otra
        explícitamente.
      </p>
      <footer>
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
          Cerrar conservando borrador
        </button>
        <button className="primary" disabled={busy}>
          <Save size={15} />
          Guardar versión
        </button>
      </footer>
    </form>
  );
}
function KnowledgeReader({
  memberId,
  articleId,
  companies,
  staff,
  administrator,
  onClose,
  onChanged,
  legacy = false,
}: {
  memberId: string;
  articleId: number;
  companies: CustomerCompany[];
  staff: boolean;
  administrator: boolean;
  onClose: () => void;
  onChanged: () => void;
  legacy?: boolean;
}) {
  const [revision, setRevision] = useState(0),
    [cursor, setCursor] = useState<number | null>(null),
    [editing, setEditing] = useState(false),
    [preview, setPreview] = useState<KnowledgeRevision | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [reviewNote, setReviewNote] = useState(''),
    [state, setState] = useState<{ key: string; data: KnowledgeDetail | null; error: string }>({
      key: '',
      data: null,
      error: '',
    }),
    sending = useRef(false),
    key = `${memberId}:${staff}:${administrator}:${legacy}:${articleId}:${cursor}:${revision}`;
  useEffect(() => {
    const controller = new AbortController();
    void knowledgeRequest<KnowledgeDetail>(
      memberId,
      legacy
        ? `/api/articles/${articleId}`
        : `/api/knowledge/${articleId}${cursor === null ? '' : `?historyCursor=${cursor}`}`,
      'GET',
      undefined,
      controller.signal,
    )
      .then(data => {
        if (!controller.signal.aborted) setState({ key, data, error: '' });
      })
      .catch(reason => {
        if (!controller.signal.aborted)
          setState({
            key,
            data: null,
            error: reason instanceof Error ? reason.message : 'No se pudo cargar el artículo.',
          });
      });
    return () => controller.abort();
  }, [memberId, articleId, cursor, key, legacy]);
  const readerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    readerRef.current?.scrollIntoView({ block: 'start' });
    readerRef.current?.focus({ preventScroll: true });
  }, []);
  const data = state.key === key ? state.data : null,
    article = data?.article,
    refresh = () => {
      setRevision(value => value + 1);
      onChanged();
    };
  const review = async (action: 'request' | 'approve' | 'changes') => {
    if (!article || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const payload = { expectedVersion: article.version, action, note: reviewNote },
        scope = `${memberId}:knowledge-review:${article.id}`,
        operations = getDraftOperations();
      await knowledgeRequest(memberId, `/api/knowledge/${article.id}/review`, 'POST', {
        ...payload,
        operationId: operations.forPayload(scope, payload),
      });
      operations.clear(scope);
      setReviewNote('');
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo registrar la revisión.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <section ref={readerRef} tabIndex={-1} className="kr-dialog kr-reader" aria-label="Lectura de artículo">
      <header>
        <h3>
          <BookOpen size={18} />
          Artículo
        </h3>
        <button className="icon-button" type="button" aria-label="Cerrar artículo" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <Feedback error={error || state.error} />
      {!data && !state.error ? (
        <SkeletonList label="Cargando artículo…" rows={1} lines={4} />
      ) : (
        article && (
          <>
            <span className="kr-eyebrow">{article.category}</span>
            <h2>{article.title}</h2>
            {staff && (
              <p className="kr-private">
                {STATES[article.reviewState]} · versión de contenido {article.contentRevision}
                {article.archived ? ' · Archivado' : ''}
              </p>
            )}
            <div className="kr-body">{article.body}</div>
            {staff && data.reader === 'staff' && (
              <>
                <div className="kr-actions">
                  <button className="secondary" type="button" onClick={() => setEditing(value => !value)}>
                    <FileText size={15} />
                    Editar borrador
                  </button>
                  <button className="secondary" type="button" onClick={refresh}>
                    <RefreshCw size={15} />
                    Actualizar
                  </button>
                  {administrator && (
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (sending.current) return;
                        sending.current = true;
                        setBusy(true);
                        try {
                          await knowledgeRequest(memberId, `/api/knowledge/${article.id}`, 'PATCH', {
                            expectedVersion: article.version,
                            title: article.title,
                            category: article.category,
                            body: article.body,
                            archived: !article.archived,
                          });
                          refresh();
                        } catch (reason) {
                          setError(reason instanceof Error ? reason.message : 'No se pudo archivar.');
                        } finally {
                          sending.current = false;
                          setBusy(false);
                        }
                      }}
                    >
                      {article.archived ? 'Reactivar' : 'Archivar'}
                    </button>
                  )}
                </div>
                {editing && (
                  <KnowledgeEditor
                    key={`${memberId}:${article.id}:${article.version}`}
                    memberId={memberId}
                    article={article}
                    onCancel={() => setEditing(false)}
                    onSaved={() => {
                      setEditing(false);
                      refresh();
                    }}
                  />
                )}
                <section className="kr-workflow">
                  <h3>
                    <Check size={17} />
                    Revisión editorial
                  </h3>
                  <label>
                    Comentario de revisión
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={reviewNote}
                      disabled={busy}
                      onChange={event => setReviewNote(event.target.value)}
                    />
                  </label>
                  <div className="kr-actions">
                    {article.reviewState !== 'review' ? (
                      <button
                        className="secondary"
                        type="button"
                        disabled={busy || article.archived || article.reviewState === 'approved'}
                        onClick={() => void review('request')}
                      >
                        Solicitar revisión
                      </button>
                    ) : administrator ? (
                      <>
                        <button
                          className="primary"
                          type="button"
                          disabled={busy}
                          onClick={() => void review('approve')}
                        >
                          Aprobar versión
                        </button>
                        <button
                          className="secondary"
                          type="button"
                          disabled={busy}
                          onClick={() => void review('changes')}
                        >
                          Solicitar cambios
                        </button>
                      </>
                    ) : (
                      <p>Un administrador debe revisar esta versión.</p>
                    )}
                  </div>
                  {data.reviews.slice(0, 5).map(item => (
                    <p key={item.id} className="kr-review-note">
                      <Clock size={12} />
                      {item.status === 'pending'
                        ? 'Pendiente'
                        : item.status === 'approved'
                          ? 'Aprobada'
                          : item.status === 'superseded'
                            ? 'Sustituida por otra versión'
                            : 'Cambios solicitados'}{' '}
                      · {formatDate(item.decidedAt || item.requestedAt)}
                      {item.note ? ` · ${item.note}` : ''}
                    </p>
                  ))}
                </section>
                {administrator && (
                  <PublicationForm
                    key={`${memberId}:${article.id}:${article.version}`}
                    memberId={memberId}
                    data={data}
                    companies={companies}
                    onSaved={refresh}
                  />
                )}
                <section className="kr-workflow">
                  <h3>
                    <History size={17} />
                    Versiones conservadas
                  </h3>
                  {!data.revisions.length && (
                    <p>El contenido existente se conservará como versión inicial al editarlo o solicitar revisión.</p>
                  )}
                  <div className="kr-version-list">
                    {data.revisions.map(item => (
                      <button className="secondary" type="button" key={item.id} onClick={() => setPreview(item)}>
                        v{item.revision} · {item.origin === 'legacy' ? 'Estado conservado' : formatDate(item.createdAt)}
                        {item.approved ? ' · Aprobada' : ''}
                      </button>
                    ))}
                  </div>
                  {preview && (
                    <article className="kr-version-preview">
                      <header>
                        <h3>
                          Versión {preview.revision} · {preview.title}
                        </h3>
                        <button
                          className="icon-button"
                          type="button"
                          aria-label="Cerrar versión"
                          onClick={() => setPreview(null)}
                        >
                          <X size={16} />
                        </button>
                      </header>
                      <p>{preview.changeNote}</p>
                      <div className="kr-body">{preview.body}</div>
                    </article>
                  )}
                  <div className="kr-actions">
                    {cursor !== null && (
                      <button className="secondary" type="button" onClick={() => setCursor(null)}>
                        Más recientes
                      </button>
                    )}
                    {data.historyNextCursor !== null && (
                      <button className="secondary" type="button" onClick={() => setCursor(data.historyNextCursor)}>
                        Versiones anteriores
                      </button>
                    )}
                  </div>
                </section>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
function PublicationForm({
  memberId,
  data,
  companies,
  onSaved,
}: {
  memberId: string;
  data: KnowledgeDetail;
  companies: CustomerCompany[];
  onSaved: () => void;
}) {
  const approved = [
      ...new Map(
        [
          ...data.revisions.filter(row => row.approved).map(row => ({ id: row.id, revision: row.revision })),
          ...data.publications.filter(row => row.active).map(row => ({ id: row.revisionId, revision: row.revision })),
        ].map(row => [row.id, row]),
      ).values(),
    ].sort((a, b) => b.revision - a.revision),
    [revisionId, setRevisionId] = useState(approved[0]?.id || ''),
    [selected, setSelected] = useState(data.publications.filter(row => row.active).map(row => row.companyId)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    sending = useRef(false);
  return (
    <form
      className="kr-workflow"
      onSubmit={async event => {
        event.preventDefault();
        if (sending.current || !revisionId) return;
        sending.current = true;
        setBusy(true);
        setError('');
        try {
          const payload = { expectedVersion: data.article.version, revisionId, companyIds: [...selected].sort() },
            scope = `${memberId}:knowledge-publication:${data.article.id}`,
            operations = getDraftOperations();
          await knowledgeRequest(memberId, `/api/knowledge/${data.article.id}/publications`, 'PUT', {
            ...payload,
            operationId: operations.forPayload(scope, payload),
          });
          operations.clear(scope);
          onSaved();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'No se pudo publicar.');
        } finally {
          sending.current = false;
          setBusy(false);
        }
      }}
    >
      <h3>
        <Upload size={17} />
        Publicación por empresa
      </h3>
      <p>
        Selecciona una versión aprobada y las empresas que podrán leerla. Quitar una empresa retira su acceso y conserva
        el historial.
      </p>
      <Feedback error={error} />
      {!approved.length ? (
        <p>Primero aprueba una versión. El artículo sigue siendo interno.</p>
      ) : (
        <>
          <label>
            Versión aprobada
            <select value={revisionId} disabled={busy} onChange={event => setRevisionId(event.target.value)}>
              {approved.map(item => (
                <option value={item.id} key={item.id}>
                  Versión {item.revision}
                </option>
              ))}
            </select>
          </label>
          <fieldset disabled={busy} className="kr-company-list">
            <legend>Empresas autorizadas</legend>
            {!companies.length ? (
              <p>No hay empresas registradas.</p>
            ) : (
              companies.map(company => (
                <label className="kr-check" key={company.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(company.id)}
                    onChange={event =>
                      setSelected(ids =>
                        event.target.checked ? [...ids, company.id] : ids.filter(id => id !== company.id),
                      )
                    }
                  />
                  {company.name}
                </label>
              ))
            )}
          </fieldset>
          {selected.length > 100 && (
            <p className="kr-error" role="alert">
              Selecciona como máximo 100 empresas.
            </p>
          )}
          <button
            className="primary"
            disabled={busy || selected.length > 100 || (data.article.archived && selected.length > 0)}
          >
            <Check size={15} />
            Guardar publicación
          </button>
        </>
      )}
    </form>
  );
}
export function KnowledgeSuggestions({ memberId, query }: { memberId: string; query: string }) {
  const returnFocus = useRef<HTMLButtonElement>(null);
  const q = query.trim().slice(0, 160),
    [state, setState] = useState<{ key: string; items: KnowledgeArticle[]; error: string }>({
      key: '',
      items: [],
      error: '',
    }),
    [selected, setSelected] = useState<number | null>(null),
    key = `${memberId}:${q}`;
  useEffect(() => {
    if (q.length < 3) return;
    const controller = new AbortController(),
      timer = setTimeout(() => {
        void knowledgeRequest<KnowledgePage>(
          memberId,
          `/api/knowledge/suggestions?q=${encodeURIComponent(q)}`,
          'GET',
          undefined,
          controller.signal,
        )
          .then(page => {
            if (!controller.signal.aborted) setState({ key, items: page.items, error: '' });
          })
          .catch(reason => {
            if (!controller.signal.aborted)
              setState({
                key,
                items: [],
                error: reason instanceof Error ? reason.message : 'No se pudieron consultar las sugerencias.',
              });
          });
      }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memberId, q, key]);
  if (q.length < 3) return null;
  const current = state.key === key ? state : null;
  return (
    <section className="kr-panel kr-suggestions">
      <h3>
        <BookOpen size={16} />
        Antes de enviar, revisa estas soluciones
      </h3>
      <Feedback error={current?.error || ''} />
      {!current ? (
        <SkeletonList label="Buscando guías…" rows={2} lines={1} />
      ) : !current.items.length ? (
        <p>No encontramos una guía relacionada. Puedes continuar con tu solicitud.</p>
      ) : (
        <ul>
          {current.items.map(item => (
            <li key={item.id}>
              <button
                className="kr-link"
                type="button"
                aria-expanded={selected === item.id}
                onClick={event => {
                  returnFocus.current = event.currentTarget;
                  setSelected(item.id);
                }}
              >
                {item.title}
                <ArrowRight size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected !== null && (
        <KnowledgeReader
          key={`${memberId}:${selected}`}
          memberId={memberId}
          articleId={selected}
          companies={[]}
          staff={false}
          administrator={false}
          onClose={() => {
            setSelected(null);
            returnFocus.current?.focus();
          }}
          onChanged={() => undefined}
        />
      )}
    </section>
  );
}

/** The paused library remains available to active staff, with no version/publication writes. */
/**
 * The paused library, read-only. With no guides at all it is not a tool anyone can use, so it shrinks to one line
 * (or nothing, with `hideWhenEmpty`) instead of a search box and pages over an empty list.
 */
export function LegacyKnowledgePanel({
  memberId,
  hideWhenEmpty = false,
}: {
  memberId: string;
  hideWhenEmpty?: boolean;
}) {
  const returnFocus = useRef<HTMLButtonElement>(null);
  const [q, setQ] = useState(''),
    [cursors, setCursors] = useState<(number | null)[]>([null]),
    [index, setIndex] = useState(0),
    [revision, setRevision] = useState(0),
    [selected, setSelected] = useState<number | null>(null),
    key = `${memberId}:${q}:${cursors[index]}:${revision}`;
  const [state, setState] = useState<KnowledgePage & { key: string; error: string }>({
    key: '',
    items: [],
    nextCursor: null,
    error: '',
  });
  useEffect(() => {
    const controller = new AbortController(),
      timer = setTimeout(
        () => {
          const params = new URLSearchParams({ q });
          if (cursors[index]) params.set('cursor', String(cursors[index]));
          void knowledgeRequest<KnowledgePage>(memberId, `/api/articles?${params}`, 'GET', undefined, controller.signal)
            .then(page => {
              if (!controller.signal.aborted) setState({ ...page, key, error: '' });
            })
            .catch(reason => {
              if (!controller.signal.aborted)
                setState({
                  key,
                  items: [],
                  nextCursor: null,
                  error: reason instanceof Error ? reason.message : 'No se pudo consultar la biblioteca.',
                });
            });
        },
        q ? 250 : 0,
      );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memberId, q, cursors, index, key]);
  const current = state.key === key ? state : null;
  const nothingAtAll = Boolean(current && !current.error && !current.items.length && !q && index === 0);
  if (nothingAtAll)
    return hideWhenEmpty ? null : (
      <p className="info-note kr-empty-paused">
        <BookOpen size={18} aria-hidden="true" />
        Aún no hay guías internas. La biblioteca está en pausa: cuando se active, el equipo podrá escribirlas aquí.
      </p>
    );
  return (
    <section className="kr-panel panel">
      <header className="section-head">
        <div>
          <h2>
            <BookOpen size={20} />
            Biblioteca interna
          </h2>
          <p>Edición, revisión y publicaciones en pausa. Las guías existentes siguen disponibles para el equipo.</p>
        </div>
        <span className="kr-private">
          <ShieldCheck size={14} />
          Solo lectura
        </span>
      </header>
      <div className="kr-controls">
        <label className="kr-search">
          <Search size={15} />
          <input
            value={q}
            maxLength={160}
            aria-label="Buscar en biblioteca interna"
            placeholder="Buscar una guía…"
            onChange={event => {
              setQ(event.target.value);
              setCursors([null]);
              setIndex(0);
            }}
          />
        </label>
        <button type="button" className="secondary" onClick={() => setRevision(value => value + 1)}>
          <RefreshCw size={15} />
          Actualizar
        </button>
      </div>
      <Feedback error={current?.error || ''} />
      {!current ? (
        <SkeletonList label="Cargando biblioteca…" rows={3} lines={2} />
      ) : !current.items.length ? (
        <EmptyState icon={<BookOpen size={22} />} title="Sin guías" text="No hay guías para esta búsqueda." />
      ) : (
        <div className="kr-cards">
          {current.items.map(article => (
            <article key={article.id}>
              <span className="kr-eyebrow">{article.category}</span>
              <h3>{article.title}</h3>
              <p className="kr-excerpt">{article.body}</p>
              <button
                type="button"
                className="kr-link"
                aria-expanded={selected === article.id}
                onClick={event => {
                  returnFocus.current = event.currentTarget;
                  setSelected(article.id);
                }}
              >
                Leer guía
                <ArrowRight size={14} />
              </button>
            </article>
          ))}
        </div>
      )}
      <div className="kr-pages">
        <button
          type="button"
          className="secondary"
          disabled={!index || !current}
          onClick={() => setIndex(value => value - 1)}
        >
          <ArrowLeft size={14} />
          Anterior
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!current?.nextCursor}
          onClick={() => {
            if (current?.nextCursor) {
              setCursors(values => [...values.slice(0, index + 1), current.nextCursor]);
              setIndex(value => value + 1);
            }
          }}
        >
          Siguiente
          <ArrowRight size={14} />
        </button>
      </div>
      {selected !== null && (
        <KnowledgeReader
          key={`${memberId}:${selected}`}
          memberId={memberId}
          articleId={selected}
          staff={false}
          administrator={false}
          companies={[]}
          legacy
          onClose={() => {
            setSelected(null);
            returnFocus.current?.focus();
          }}
          onChanged={() => undefined}
        />
      )}
    </section>
  );
}
