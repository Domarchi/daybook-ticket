/**
 * Marca por empresa, on the sign-in page: what a visitor without a session may see of a workspace's identity.
 * Pure: lib/brand-identity.ts (loginCompany) reads the workspace and this file decides what, if anything, reaches
 * the page; the logo is read only after loginBrandShown says yes.
 *
 * Two ways lead to a company's sign-in page, and they are not equally private:
 * - an invitation link: whoever holds it was invited by that company, so its brand is no news to them;
 * - the workspace's own address (`/w/<id>`): anyone can type it, so the brand shows only when an administrator
 *   chose to (`brand.login`), and never for the shared entrance (`/`, the first workspace).
 */
import type { WorkspaceBrand } from './brand-identity';
import type { BrandSettings } from './types';

export interface LoginBrand {
  name: string;
  color: string | null;
  style: BrandSettings['style'];
  bar: BrandSettings['bar'];
  credit: boolean;
  showName: boolean;
  /** The logo inline: this page has no session to fetch it with. */
  logo: { src: string; width: number; height: number } | null;
}

/**
 * Whether the page shows anything of the workspace at all. Needs no logo: lib/brand-identity.ts asks this first
 * and reads the picture only when the answer is yes.
 */
export function loginBrandShown(
  identity: Pick<WorkspaceBrand, 'workspaceId' | 'brand'>,
  via: 'invitation' | 'address',
): boolean {
  const { brand } = identity;
  return via === 'invitation' || (brand.style === 'corporate' && brand.login && identity.workspaceId !== 'daybook');
}

export function loginBrand(identity: WorkspaceBrand | null, via: 'invitation' | 'address'): LoginBrand | null {
  if (!identity || !loginBrandShown(identity, via)) return null;
  const { brand, name } = identity;
  const corporate = brand.style === 'corporate';
  // The family look only brings its colour: the page still says Daybook.
  if (!corporate) return brand.color ? { ...family, name, color: brand.color } : null;
  const logo =
    brand.logo && identity.logoBase64 && /^[A-Za-z0-9+/]+={0,2}$/.test(identity.logoBase64)
      ? {
          src: `data:image/png;base64,${identity.logoBase64}`,
          width: brand.logo.width,
          height: brand.logo.height,
        }
      : null;
  return {
    name,
    color: brand.color,
    style: 'corporate',
    bar: brand.bar,
    credit: brand.credit,
    showName: !logo || brand.showName,
    logo,
  };
}

const family = { style: 'daybook', bar: 'neutral', credit: false, showName: true, logo: null } as const;
