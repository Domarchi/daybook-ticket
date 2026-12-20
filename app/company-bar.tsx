import { ArrowLeftRight } from 'lucide-react';
import Link from 'next/link';
import type { BrandSettings } from '@/lib/types';
import { workspaceApiPath } from '@/lib/workspace-model';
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

/** The company's logo as the page shows it: where to fetch it and the size to reserve. */
export interface CompanyLogo {
  src: string;
  width: number;
  height: number;
}

/** Where a workspace's logo is served from; the hash makes a new logo a new address, so it can be cached for good. */
export function companyLogo(brand: Pick<BrandSettings, 'logo'>, workspaceId: string): CompanyLogo | null {
  return brand.logo
    ? {
        src: `${workspaceApiPath('/api/settings/logo', workspaceId)}?v=${brand.logo.hash}`,
        width: brand.logo.width,
        height: brand.logo.height,
      }
    : null;
}

/**
 * Who the help desk belongs to: the logo (or, without one, the initial) and the name, and what this place is.
 * The logo sits on a white plate, the background logos are drawn for, so it reads on a coloured or dark bar.
 */
export function CompanyIdentity({
  name,
  logo = null,
  showName = true,
}: {
  name: string;
  logo?: CompanyLogo | null;
  /** With a logo, whether to write the name next to it. Without one the name always shows. */
  showName?: boolean;
}) {
  return (
    <span className="company-identity">
      {logo ? (
        <span className="company-logo">
          {/* A small PNG served by this app with its own cache; next/image would add nothing. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo.src} alt={showName ? '' : name} width={logo.width} height={logo.height} />
        </span>
      ) : (
        <CompanyMark name={name} />
      )}
      {(!logo || showName) && <strong className="company-name">{name}</strong>}
      <span className="company-product">Mesa de ayuda</span>
    </span>
  );
}

/**
 * Marca por empresa, corporate look: the bar across the top of the desk with the company's identity instead of
 * Daybook's logo in the menu. «Cambiar de espacio» lives here too (in the family look it is the box in the rail).
 */
export function CompanyBar({
  name,
  logo,
  showName,
  workspacesHref,
}: {
  name: string;
  logo: CompanyLogo | null;
  showName: boolean;
  workspacesHref: string;
}) {
  return (
    <header className="company-bar">
      <CompanyIdentity name={name} logo={logo} showName={showName} />
      <Link href={workspacesHref} className="company-switch">
        <ArrowLeftRight size={16} aria-hidden="true" />
        <span>Cambiar de espacio</span>
      </Link>
    </header>
  );
}
