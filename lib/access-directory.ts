import { normalizeSearch } from './combobox';
import type { Member } from './types';

export type DirectoryFilter = 'all' | 'staff' | 'client' | 'invited';

/**
 * The people shown in «Directorio de accesos»: the role filter and a search by name, email, phone or company,
 * without caring about accents or capitals.
 */
export function filterDirectory(
  members: Member[],
  { filter, search, companyNames }: { filter: string; search: string; companyNames: Map<string, string> },
): Member[] {
  const needle = normalizeSearch(search);
  return members.filter(
    member =>
      (filter === 'all' ||
        (filter === 'staff' && member.role !== 'client') ||
        (filter === 'client' && member.role === 'client') ||
        (filter === 'invited' && member.status === 'invited')) &&
      (!needle ||
        normalizeSearch(
          [member.name, member.email, member.phone ?? '', companyNames.get(member.customerCompanyId ?? '') ?? ''].join(
            ' ',
          ),
        ).includes(needle)),
  );
}
