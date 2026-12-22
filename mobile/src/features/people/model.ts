import type { Member, WorkspaceData } from '@/data';
import type { BadgeTone } from '@/ui';

/**
 * How the app names each profile, the same words as the web (lib/role-labels.ts; scripts/mobile-labels.test.ts keeps
 * them equal). Only words: the roles stay owner, admin, agent and client, and a client with companyAccess='manager'
 * is the same role with a wider reach.
 */
export const ROLE_LABELS = {
  owner: 'Admin de empresa (propietario)',
  admin: 'Admin de empresa',
  agent: 'Agente',
  client: 'Usuario',
} as const;
export const COMPANY_MANAGER_LABEL = 'Usuario gestor de su empresa cliente';

/** The label of a person: their role, or «Usuario gestor…» for a client who sees all of their company's tickets. */
export function memberRoleLabel(member: Pick<Member, 'role' | 'companyAccess'>): string {
  if (member.role === 'client' && member.companyAccess === 'manager') return COMPANY_MANAGER_LABEL;
  return ROLE_LABELS[member.role];
}

/** Whether the viewer can invite people and change their access (the server checks it again). */
export function canManage(role: Member['role']): boolean {
  return role === 'owner' || role === 'admin';
}

export type AccessState = 'active' | 'invited' | 'expired' | 'revoked';

/** Where a person's access stands, with an invitation past its date told apart. */
export function accessState(member: Pick<Member, 'status' | 'invitationExpiresAt'>, now = new Date()): AccessState {
  if (member.status === 'revoked') return 'revoked';
  if (member.status === 'invited')
    return member.invitationExpiresAt && Date.parse(member.invitationExpiresAt) < now.getTime() ? 'expired' : 'invited';
  return 'active';
}

export const ACCESS_LABELS: Record<AccessState, { label: string; tone: BadgeTone }> = {
  active: { label: 'Activa', tone: 'success' },
  invited: { label: 'Invitación pendiente', tone: 'warning' },
  expired: { label: 'Invitación vencida', tone: 'danger' },
  revoked: { label: 'Sin acceso', tone: 'neutral' },
};

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** People whose name, email or company contain every word typed, accents and case aside. */
export function matchPeople(members: Member[], companies: WorkspaceData['companies'], query: string): Member[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const company = (member: Member) => companies.find(item => item.id === member.customerCompanyId)?.name ?? '';
  return members
    .filter(member => words.every(word => fold(`${member.name} ${member.email} ${company(member)}`).includes(word)))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** A person in one line: email, company and, for the team or a company manager, the profile. */
export function personDetail(member: Member, companies: WorkspaceData['companies']): string {
  const company = companies.find(item => item.id === member.customerCompanyId)?.name;
  const label = memberRoleLabel(member);
  const shown = member.role === 'client' ? [company, label === ROLE_LABELS.client ? null : label] : [label];
  return [member.email, ...shown].filter(Boolean).join(' · ');
}
