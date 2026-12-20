/**
 * Marca por empresa, on the sign-in page: what a visitor without a session may see of a workspace's identity.
 * Pure: app/login/page.tsx reads the workspace (lib/brand-identity.ts) and this file decides what, if anything,
 * reaches the page.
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

export function loginBrand(identity: WorkspaceBrand | null, via: 'invitation' | 'address'): LoginBrand | null {
  if (!identity) return null;
  const { brand, name } = identity;
  const corporate = brand.style === 'corporate';
  if (via === 'address' && !(corporate && brand.login && identity.workspaceId !== 'daybook')) return null;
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
