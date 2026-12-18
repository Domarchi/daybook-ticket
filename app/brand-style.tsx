import { brandStyleSheet } from '@/lib/brand-theme';

/**
 * Marca por empresa: paints the page with the workspace's colour while its desk or portal is on screen.
 * Without a colour it renders nothing and Daybook's palette stays. The sheet only holds values derived in
 * lib/brand-theme.ts (six hex digits each), never text typed by a person.
 */
export function BrandStyle({ color }: { color: string | null | undefined }) {
  const css = brandStyleSheet(color);
  return css ? <style data-brand-style="">{css}</style> : null;
}
