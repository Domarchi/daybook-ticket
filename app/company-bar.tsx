import { ArrowLeftRight } from 'lucide-react';
import Link from 'next/link';
import './brand-corporate.css';

/** Text of the footers when the workspace chose to say what runs its help desk. */
export const DAYBOOK_CREDIT = 'Con tecnología de Daybook Ticket';

/** The company's initial in a square: its mark until it uploads a logo. */
export function CompanyMark({ name }: { name: string }) {
  const initial = [...name.trim()][0]?.toLocaleUpperCase('es') ?? '';
  return (
    <span className="company-mark" aria-hidden="true">
      {initial}
    </span>
  );
}

/** Who the help desk belongs to: mark and name, and what this place is. */
export function CompanyIdentity({ name }: { name: string }) {
  return (
    <span className="company-identity">
      <CompanyMark name={name} />
      <strong className="company-name">{name}</strong>
      <span className="company-product">Mesa de ayuda</span>
    </span>
  );
}

/**
 * Marca por empresa, corporate look: the bar across the top of the desk with the company's identity instead of
 * Daybook's logo in the menu. «Cambiar de espacio» lives here too (in the family look it is the box in the rail).
 */
export function CompanyBar({ name, workspacesHref }: { name: string; workspacesHref: string }) {
  return (
    <header className="company-bar">
      <CompanyIdentity name={name} />
      <Link href={workspacesHref} className="company-switch">
        <ArrowLeftRight size={16} aria-hidden="true" />
        <span>Cambiar de espacio</span>
      </Link>
    </header>
  );
}
