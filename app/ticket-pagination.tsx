'use client';
import { useEffect, useState } from 'react';
import { countOf } from '@/lib/plural';
import { ArrowLeft, ArrowRight, LoaderCircle, RefreshCw, Search, Users } from 'lucide-react';
import { readTicketResource } from '@/hooks/use-ticket-search';
import type { ContactPage } from '@/lib/ticket-search';
import './ticket-search.css';
import { SkeletonTable } from './estados';
import { contactPhoneHref } from '@/lib/contact-phone';
import './admin-lists.css';

export function TicketPagination({
  index,
  shown,
  total,
  nextCursor,
  previous,
  next,
  loading,
}: {
  index: number;
  shown: number;
  total: number;
  nextCursor: string | null;
  previous: () => void;
  next: () => void;
  loading: boolean;
}) {
  return (
    <div className="ticket-pagination">
      <span>
        {loading ? 'Actualizando…' : `${total} ${total === 1 ? 'resultado' : 'resultados'} · ${shown} en esta página`}
      </span>
      <nav aria-label="Páginas de tickets">
        <button className="secondary" type="button" disabled={index === 0 || loading} onClick={previous}>
          <ArrowLeft size={15} />
          Anterior
        </button>
        <span>Página {index + 1}</span>
        <button className="secondary" type="button" disabled={!nextCursor || loading} onClick={next}>
          Siguiente
          <ArrowRight size={15} />
        </button>
      </nav>
    </div>
  );
}

export function ConversationPagination({ loading, onLoad }: { loading: boolean; onLoad: () => void }) {
  return (
    <div className="conversation-pagination">
      <button type="button" className="secondary" disabled={loading} onClick={onLoad}>
        {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}Cargar mensajes anteriores
      </button>
    </div>
  );
}

export function ContactDirectory({
  memberId,
  refreshKey,
  onSearch,
}: {
  memberId: string;
  refreshKey?: string;
  onSearch: (email: string) => void;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]),
    [index, setIndex] = useState(0);
  const [typed, setTyped] = useState(''),
    [query, setQuery] = useState('');
  const [state, setState] = useState<{ key: string; page: ContactPage | null; error: string; loading: boolean }>({
    key: '',
    page: null,
    error: '',
    loading: true,
  });
  // A new search starts again from the first page.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(typed.trim());
      setCursors([null]);
      setIndex(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const cursor = cursors[index],
    key = `${memberId}:${query}:${cursor ?? ''}`;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState(previous => ({ key, page: previous.key === key ? previous.page : null, error: '', loading: true }));
      try {
        const params = new URLSearchParams({ ...(cursor ? { cursor } : {}), ...(query ? { q: query } : {}) });
        const page = await readTicketResource<ContactPage>(
          `/api/tickets/contacts${params.size ? `?${params}` : ''}`,
          memberId,
          controller.signal,
        );
        if (!controller.signal.aborted) setState({ key, page, error: '', loading: false });
      } catch (failure) {
        if (!controller.signal.aborted)
          setState({
            key,
            page: null,
            error: failure instanceof Error ? failure.message : 'No se pudo cargar el directorio.',
            loading: false,
          });
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, cursor, query, memberId, refreshKey]);
  const page = state.key === key ? state.page : null,
    loading = state.key !== key || state.loading;
  return (
    <div className="panel contact-directory">
      <div className="section-head">
        <h2>
          <Users size={18} />
          Directorio de contactos
        </h2>
        <span>{countOf(page?.total ?? 0, 'contacto', 'contactos')}</span>
      </div>
      <div className="admin-list-tools">
        <label className="admin-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Buscar contacto</span>
          <input
            type="search"
            value={typed}
            onChange={event => setTyped(event.target.value)}
            placeholder="Buscar por nombre, correo o empresa"
            maxLength={120}
          />
        </label>
      </div>
      {state.error && (
        <p role="alert" className="ticket-search-feedback">
          {state.error}
        </p>
      )}
      {loading && !page ? (
        <SkeletonTable label="Cargando contactos…" rows={4} columns={4} />
      ) : page && page.total === 0 ? (
        <p className="ticket-search-feedback">
          {query ? 'Ningún contacto coincide con la búsqueda.' : 'Aún no hay solicitantes.'}
        </p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table contact-table">
            <thead>
              <tr>
                <th>Contacto</th>
                <th>Empresa</th>
                <th>Celular</th>
                <th>Equipos</th>
                <th>Tickets</th>
                <th>
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {page?.items.map(contact => (
                <tr key={contact.email}>
                  <td>
                    <strong>{contact.name}</strong>
                    <a href={`mailto:${contact.email}`}>{contact.email}</a>
                  </td>
                  <td data-label="Empresa">
                    {contact.companyName ?? <span className="admin-muted">Sin empresa</span>}
                  </td>
                  <td data-label="Celular">
                    {contact.phone ? (
                      <a href={contactPhoneHref(contact.phone)}>{contact.phone}</a>
                    ) : (
                      <span className="admin-muted">—</span>
                    )}
                  </td>
                  <td data-label="Equipos">
                    {contact.equipment.length ? (
                      <span className="admin-tags">
                        {contact.equipment.map(tag => (
                          <span key={tag}>{tag}</span>
                        ))}
                      </span>
                    ) : (
                      <span className="admin-muted">—</span>
                    )}
                  </td>
                  <td data-label="Tickets">
                    {countOf(contact.total, 'ticket', 'tickets')}
                    {contact.active > 0 && <small>{countOf(contact.active, 'activo', 'activos')}</small>}
                  </td>
                  <td>
                    <button type="button" className="text-button" onClick={() => onSearch(contact.email)}>
                      Ver tickets<span className="sr-only"> de {contact.name}</span>
                      <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <TicketPagination
        index={index}
        shown={page?.items.length ?? 0}
        total={page?.total ?? 0}
        nextCursor={page?.nextCursor ?? null}
        loading={loading}
        previous={() => setIndex(value => Math.max(0, value - 1))}
        next={() => {
          if (page?.nextCursor) {
            setCursors(previous => [...previous.slice(0, index + 1), page.nextCursor]);
            setIndex(value => value + 1);
          }
        }}
      />
    </div>
  );
}
