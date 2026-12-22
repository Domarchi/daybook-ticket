/**
 * Marca por empresa, in email: the colours and the logo a corporate workspace's notifications carry instead of
 * Daybook's. Pure (no database, no Node APIs): lib/brand-identity.ts reads the workspace and this file turns it
 * into the handful of values the two email moulds use. Every colour comes from lib/brand-theme.ts (six hex digits
 * derived from the chosen colour); the only free text is the company's name, which the moulds escape.
 */
import { brandPalette, CORPORATE_NEUTRAL } from './brand-theme';
import type { BrandSettings } from './types';

/** Content-ID of the company's logo; the sender attaches the PNG under this id. */
export const COMPANY_LOGO_CID = 'company-logo';
/**
 * Largest logo an email carries, as base64 text (about 64 KiB of PNG). Every email keeps its own copy of what was
 * sent, so a heavier logo would be stored once per message: above this size the email writes the name instead.
 */
export const MAIL_LOGO_MAX_BASE64 = 88_000;
/** The box the logo is shown in, in CSS pixels. */
const LOGO_BOX = { width: 180, height: 36 };

export interface MailLogo {
  cid: string;
  base64: string;
  /** Display size, already fitted to the header. */
  width: number;
  height: number;
}

export interface MailBrand {
  /** The company's name, one line. */
  name: string;
  headerBg: string;
  headerText: string;
  /** The line under the header: the colour itself on a white header, nothing to add on a filled one. */
  headerRule: string;
  /** Small headings and links on white. */
  accent: string;
  buttonBg: string;
  buttonText: string;
  /** Say «Con tecnología de Daybook Ticket» in the footer. */
  credit: boolean;
  logo: MailLogo | null;
  /** With a logo, write the name next to it. Without one the name always shows. */
  showName: boolean;
}

function oneLine(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** The logo's size inside the header box, never enlarged. */
export function mailLogoSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(LOGO_BOX.width / width, LOGO_BOX.height / height, 1);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * What a workspace's emails look like, or null when they stay Daybook's: only the corporate look changes them
 * (a workspace that kept the family look keeps the family email, whatever colour it picked).
 */
export function mailBrand(input: {
  name: string;
  brand: BrandSettings;
  /** The stored PNG, as base64. Ignored unless the brand still points at a logo. */
  logoBase64?: string | null;
}): MailBrand | null {
  const name = oneLine(input.name);
  if (input.brand.style !== 'corporate' || !name) return null;
  const palette = (input.brand.color ? brandPalette(input.brand.color) : null) ?? brandPalette(CORPORATE_NEUTRAL)!;
  const filled = input.brand.bar === 'brand';
  const base64 = input.logoBase64 ?? '';
  const logo =
    input.brand.logo && base64 && base64.length <= MAIL_LOGO_MAX_BASE64 && /^[A-Za-z0-9+/]+={0,2}$/.test(base64)
      ? { cid: COMPANY_LOGO_CID, base64, ...mailLogoSize(input.brand.logo.width, input.brand.logo.height) }
      : null;
  return {
    name,
    headerBg: filled ? palette.color : '#ffffff',
    headerText: filled ? palette.onColor : '#11120f',
    headerRule: palette.color,
    accent: palette.light.brand,
    buttonBg: palette.color,
    buttonText: palette.onColor,
    credit: input.brand.credit,
    logo,
    showName: !logo || input.brand.showName,
  };
}

/** The attachment that goes with `brand.logo`, for the provider's payload. */
export function mailLogoAttachment(brand: MailBrand | null | undefined) {
  return brand?.logo
    ? [{ filename: 'logo.png', content: brand.logo.base64, content_type: 'image/png', content_id: brand.logo.cid }]
    : [];
}

export const MAIL_CREDIT = 'Con tecnología de Daybook Ticket';
