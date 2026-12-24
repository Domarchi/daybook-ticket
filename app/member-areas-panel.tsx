'use client';
import { useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, Layers, Pencil, Plus } from 'lucide-react';
import { AREA_NAME_MAX, MAX_AREAS } from '@/lib/member-attributes-model';
import type { MemberArea } from '@/lib/types';
import { request, type DeskRun } from './desk-parts/shared';
import './member-attributes.css';

/**
 * F1 — «Áreas de los usuarios», its own block in Ajustes del espacio › General. An administrator creates, renames,
 * archives and restores the areas of this workspace (at most MAX_AREAS, archived ones included). There is no delete:
 * an archived area stays with the people already in it and cannot be chosen for anybody new. Every change sends the
 * version it saw; the server answers 409 when somebody else changed the area meanwhile.
 */
export function MemberAreasPanel({ areas, busy, run }: { areas: MemberArea[]; busy: boolean; run: DeskRun }) {
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const full = areas.length >= MAX_AREAS;
  const active = areas.filter(area => !area.archived).length;

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const created = await run(() => request('/api/areas', 'POST', { name }), 'Área creada');
    if (created) setName('');
  };
  const change = (area: MemberArea, body: { name?: string; archived?: boolean }, message: string) =>
    run(() => request(`/api/areas/${area.id}`, 'PATCH', { expectedVersion: area.version ?? 0, ...body }), message);

  return (
    <section className="panel member-areas-panel" aria-labelledby="member-areas-title">
      <div className="section-head">
        <h2 id="member-areas-title">
          <Layers size={18} aria-hidden="true" />
          Áreas de los usuarios
        </h2>
        <span className="member-areas-count">
          {active} {active === 1 ? 'activa' : 'activas'} · {areas.length} de {MAX_AREAS}
        </span>
      </div>
      <p className="member-areas-help">
        El área agrupa a los usuarios de las empresas cliente (por ejemplo, Finanzas o Bodega). Se asigna al invitar o
        en «Equipo y clientes». Archivar un área no la quita a quienes ya la tienen, pero deja de ofrecerse.
      </p>
      <form className="member-areas-create" onSubmit={create}>
        <label>
          <span>Nombre del área</span>
          <input
            value={name}
            required
            maxLength={AREA_NAME_MAX}
            placeholder="Ej.: Finanzas"
            autoComplete="off"
            disabled={busy || full}
            onChange={event => setName(event.target.value)}
          />
        </label>
        <button className="primary" disabled={busy || full || !name.trim()}>
          <Plus size={16} />
          Agregar área
        </button>
      </form>
      {full && (
        <p className="member-areas-help" role="status">
          Llegaste al máximo de {MAX_AREAS} áreas, contando las archivadas. Cambia el nombre de una o reactiva una
          archivada.
        </p>
      )}
      {areas.length ? (
        <ul className="member-areas-list" aria-label="Áreas del espacio">
          {areas.map(area => (
            <li key={area.id} className={area.archived ? 'is-archived' : undefined}>
              {renaming === area.id ? (
                <form
                  className="member-areas-rename"
                  onSubmit={async event => {
                    event.preventDefault();
                    if (await change(area, { name: draft }, 'Área actualizada')) setRenaming(null);
                  }}
                >
                  <label>
                    <span className="sr-only">Nuevo nombre de {area.name}</span>
                    <input
                      value={draft}
                      required
                      maxLength={AREA_NAME_MAX}
                      autoFocus
                      disabled={busy}
                      onChange={event => setDraft(event.target.value)}
                    />
                  </label>
                  <button className="text-button" disabled={busy || !draft.trim()}>
                    Guardar nombre
                  </button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setRenaming(null)}>
                    Cancelar
                  </button>
                </form>
              ) : (
                <>
                  <strong>{area.name}</strong>
                  {area.archived && <span className="member-areas-archived">Archivada</span>}
                  <div className="member-areas-actions">
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => {
                        setRenaming(area.id);
                        setDraft(area.name);
                      }}
                    >
                      <Pencil size={14} aria-hidden="true" />
                      Cambiar nombre<span className="sr-only"> de {area.name}</span>
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        change(area, { archived: !area.archived }, area.archived ? 'Área reactivada' : 'Área archivada')
                      }
                    >
                      {area.archived ? (
                        <ArchiveRestore size={14} aria-hidden="true" />
                      ) : (
                        <Archive size={14} aria-hidden="true" />
                      )}
                      {area.archived ? 'Reactivar' : 'Archivar'}
                      <span className="sr-only"> {area.name}</span>
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="member-areas-empty">Aún no hay áreas. Crea la primera con el nombre que usan tus clientes.</p>
      )}
    </section>
  );
}
