import { brandStyleSheet, type BrandLook } from '@/lib/brand-theme';

/**
 * Marca por empresa: paints the page with the workspace's brand while its desk or portal is on screen.
 * Without a colour or a corporate look it renders nothing and Daybook's palette stays. The sheet only holds
 * values derived in lib/brand-theme.ts (six hex digits and fixed tokens), never text typed by a person.
 */
export function BrandStyle({ color, style, bar }: { color: string | null | undefined } & Partial<BrandLook>) {
  const css = brandStyleSheet(color, { style, bar });
  return css ? <style data-brand-style="">{css}</style> : null;
}
