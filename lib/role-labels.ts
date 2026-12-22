/**
 * F7: how the interface names each profile. Only words: the roles stay owner, admin, agent and client, and a client
 * with companyAccess='manager' is the same role with a wider reach. Client-safe; /operator keeps its own vocabulary.
 */
import type { MemberRole } from './types';

export const ROLE_LABELS: Record<MemberRole, string> = {
  owner: 'Admin de empresa (propietario)',
  admin: 'Admin de empresa',
  agent: 'Agente',
  client: 'Usuario',
};
export const COMPANY_MANAGER_LABEL = 'Usuario gestor de su empresa cliente';

/** The label of a person: their role, or «Usuario gestor…» for a client who sees all of their company's tickets. */
export function memberRoleLabel(member: { role: MemberRole; companyAccess?: string | null }): string {
  if (member.role === 'client' && member.companyAccess === 'manager') return COMPANY_MANAGER_LABEL;
  return ROLE_LABELS[member.role];
}
