import { normalizeSearch } from './combobox';
import type { Member, UserTier } from './types';

export type DirectoryFilter = 'all' | 'staff' | 'client' | 'invited';

/**
 * The people shown in «Directorio de accesos»: the role filter and a search by name, email, phone, company, job title
 * or area, without caring about accents or capitals. F1: also by area ('all', 'none' for user accounts without an
 * area, or an area id) and by category ('all' or a UserTier). The team has no area nor category, so those filters
 * only ever list user accounts.
 */
export function filterDirectory<M extends Member & { userTier?: UserTier }>(
  members: M[],
  {
    filter,
    search,
    companyNames,
    areaNames = new Map(),
    area = 'all',
    tier = 'all',
  }: {
    filter: string;
    search: string;
    companyNames: Map<string, string>;
    areaNames?: Map<string, string>;
    area?: string;
    tier?: string;
  },
): M[] {
  const needle = normalizeSearch(search);
  return members.filter(
    member =>
      (filter === 'all' ||
        (filter === 'staff' && member.role !== 'client') ||
        (filter === 'client' && member.role === 'client') ||
        (filter === 'invited' && member.status === 'invited')) &&
      (area === 'all' || (member.role === 'client' && (area === 'none' ? !member.areaId : member.areaId === area))) &&
      (tier === 'all' || (member.role === 'client' && (member.userTier ?? 'normal') === tier)) &&
      (!needle ||
        normalizeSearch(
          [
            member.name,
            member.email,
            member.phone ?? '',
            companyNames.get(member.customerCompanyId ?? '') ?? '',
            member.jobTitle ?? '',
            areaNames.get(member.areaId ?? '') ?? '',
          ].join(' '),
        ).includes(needle)),
  );
}
