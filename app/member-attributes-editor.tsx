'use client';
import { useState } from 'react';
import { clientRequest } from '@/lib/client-request';
import { JOB_TITLE_MAX, USER_TIER_LABELS, USER_TIERS } from '@/lib/member-attributes-model';
import type { MemberArea, StaffMember, UserTier } from '@/lib/types';
import type { RunAction } from './team-tools';
import './member-attributes.css';

/**
 * F1 — the «Cargo y área» cell of one row of «Directorio de accesos»: the job title on top and the area below, so the
 * directory fits a 1280 px desk (I-3). The team has neither: a single dash.
 */
export function MemberJobAreaCell({ member, areaNames }: { member: StaffMember; areaNames: Map<string, string> }) {
  if (member.role !== 'client')
    return (
      <td data-label="Cargo y área">
        <span className="admin-muted">—</span>
      </td>
    );
  return (
    <td data-label="Cargo y área">
      <span className="access-job">{member.jobTitle || <span className="admin-muted">Sin cargo</span>}</span>
      <small className="access-area">
        {member.areaId ? (areaNames.get(member.areaId) ?? 'Área no disponible') : 'Sin área'}
      </small>
    </td>
  );
}

/** F1 — the category of a user account, under the role in «Rol y categoría»; for the administration only. */
export function MemberTierBadge({ member, canSetTier }: { member: StaffMember; canSetTier: boolean }) {
  if (!canSetTier || member.role !== 'client') return null;
  const tier = member.userTier ?? 'normal';
  return <span className={`access-tier ${tier}`}>{USER_TIER_LABELS[tier]}</span>;
}

/** F1 — the directory filters by area and, for the administration, by category. */
export function MemberAttributeFilters({
  areas,
  area,
  tier,
  canSetTier,
  onArea,
  onTier,
}: {
  areas: MemberArea[];
  area: string;
  tier: string;
  canSetTier: boolean;
  onArea: (value: string) => void;
  onTier: (value: string) => void;
}) {
  return (
    <>
      <select aria-label="Filtrar personas por área" value={area} onChange={event => onArea(event.target.value)}>
        <option value="all">Todas las áreas</option>
        <option value="none">Sin área</option>
        {areas.map(item => (
          <option value={item.id} key={item.id}>
            {item.archived ? `${item.name} (archivada)` : item.name}
          </option>
        ))}
      </select>
      {canSetTier && (
        <select aria-label="Filtrar personas por categoría" value={tier} onChange={event => onTier(event.target.value)}>
          <option value="all">Todas las categorías</option>
          {USER_TIERS.map(item => (
            <option value={item} key={item}>
              {USER_TIER_LABELS[item]}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

/**
 * F1 — the job title, area and category of a new user account in «Invitar persona»: active areas only, and the
 * category only for the administration. The names (jobTitle, areaId, userTier) are those the form sends and the
 * identity-check draft keeps (lib/verification-resume.ts).
 */
export function InviteAttributeFields({
  areas,
  canSetTier,
  busy,
  restored,
}: {
  areas: MemberArea[];
  canSetTier: boolean;
  busy: boolean;
  restored: { jobTitle?: string; areaId?: string; userTier?: string } | null;
}) {
  const active = areas.filter(area => !area.archived);
  return (
    <fieldset className="access-client-equipment member-attributes-fields">
      <legend>Cargo, área y categoría</legend>
      <label>
        Cargo (opcional)
        <input
          name="jobTitle"
          maxLength={JOB_TITLE_MAX}
          autoComplete="off"
          placeholder="Ej.: Jefa de finanzas"
          defaultValue={restored?.jobTitle}
          disabled={busy}
        />
      </label>
      <label>
        Área (opcional)
        <select
          name="areaId"
          defaultValue={active.some(area => area.id === restored?.areaId) ? restored?.areaId : ''}
          disabled={busy}
        >
          <option value="">{active.length ? 'Sin área' : 'Aún no hay áreas'}</option>
          {active.map(area => (
            <option value={area.id} key={area.id}>
              {area.name}
            </option>
          ))}
        </select>
      </label>
      {canSetTier && (
        <label>
          Categoría
          <select
            name="userTier"
            aria-describedby="access-tier-help"
            defaultValue={USER_TIERS.some(tier => tier === restored?.userTier) ? restored?.userTier : 'normal'}
            disabled={busy}
          >
            {USER_TIERS.map(tier => (
              <option value={tier} key={tier}>
                {USER_TIER_LABELS[tier]}
              </option>
            ))}
          </select>
        </label>
      )}
      <p id="access-tier-help" className="access-equipment-help">
        {canSetTier && 'La categoría la ve solo la administración del espacio; la persona no la ve. '}
        {active.length
          ? 'Las áreas se gestionan en Ajustes del espacio › General.'
          : 'Crea las áreas en Ajustes del espacio › General para poder asignarlas.'}
      </p>
    </fieldset>
  );
}

/**
 * F1 — the job title, area and category of a user account, in the edit panel of «Directorio de accesos». Only an
 * administrator sees and changes the category (`canSetTier`); the area list is the workspace catalog, where an
 * archived area is shown only to the person already in it.
 */
export function MemberAttributesEditor({
  member,
  areas,
  canSetTier,
  busy,
  run,
}: {
  member: StaffMember;
  areas: MemberArea[];
  canSetTier: boolean;
  busy: boolean;
  run: RunAction;
}) {
  const [jobTitle, setJobTitle] = useState(member.jobTitle ?? '');
  const [areaId, setAreaId] = useState(member.areaId ?? '');
  const [userTier, setUserTier] = useState<UserTier>(member.userTier ?? 'normal');
  const choices = areas.filter(area => !(area.archived && area.id !== member.areaId));
  const changes = {
    ...(jobTitle.trim() !== (member.jobTitle ?? '') ? { jobTitle: jobTitle.trim() || null } : {}),
    ...(areaId !== (member.areaId ?? '') ? { areaId: areaId || null } : {}),
    ...(canSetTier && userTier !== (member.userTier ?? 'normal') ? { userTier } : {}),
  };
  const changed = Object.keys(changes).length > 0;
  const disabled = busy || member.status === 'revoked';
  return (
    <div className="access-edit-company">
      <span>{canSetTier ? 'Cargo, área y categoría' : 'Cargo y área'}</span>
      <div className="member-attributes-editor">
        <label>
          <span>Cargo</span>
          <input
            aria-label={`Cargo de ${member.name}`}
            value={jobTitle}
            maxLength={JOB_TITLE_MAX}
            placeholder="Ej.: Jefa de finanzas"
            autoComplete="off"
            disabled={disabled}
            onChange={event => setJobTitle(event.target.value)}
          />
        </label>
        <label>
          <span>Área</span>
          <select
            aria-label={`Área de ${member.name}`}
            value={areaId}
            disabled={disabled}
            onChange={event => setAreaId(event.target.value)}
          >
            <option value="">Sin área</option>
            {choices.map(area => (
              <option key={area.id} value={area.id}>
                {area.archived ? `${area.name} (archivada)` : area.name}
              </option>
            ))}
          </select>
        </label>
        {canSetTier && (
          <label>
            <span>Categoría</span>
            <select
              aria-label={`Categoría de ${member.name}`}
              aria-describedby={`member-tier-help-${member.id}`}
              value={userTier}
              disabled={disabled}
              onChange={event => setUserTier(event.target.value as UserTier)}
            >
              {USER_TIERS.map(tier => (
                <option key={tier} value={tier}>
                  {USER_TIER_LABELS[tier]}
                </option>
              ))}
            </select>
          </label>
        )}
        {canSetTier && (
          <small id={`member-tier-help-${member.id}`}>
            La categoría la ve solo la administración del espacio; la persona no la ve.
          </small>
        )}
        {changed && (
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() =>
              run(
                () => clientRequest(`/api/members/${member.id}`, 'PATCH', changes),
                canSetTier ? 'Cargo, área y categoría actualizados' : 'Cargo y área actualizados',
              )
            }
          >
            {canSetTier ? 'Guardar cargo, área y categoría' : 'Guardar cargo y área'}
            <span className="sr-only"> de {member.name}</span>
          </button>
        )}
      </div>
    </div>
  );
}
