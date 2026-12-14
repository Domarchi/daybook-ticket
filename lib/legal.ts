/**
 * Who answers for Daybook Ticket in public texts (the privacy policy, the account-deletion page and the store
 * listings). Kept in one place so the web pages and the store texts never disagree. The contact email is the one the
 * owner chose to publish; while it is empty the pages point to the in-app and administrator routes only.
 */
export const LEGAL = {
  responsible: 'Daybook',
  product: 'Daybook Ticket',
  contactEmail: 'joaquindomarchi@gmail.com' as string,
  /** Date of the last change to the privacy policy, shown on the page (YYYY-MM-DD). */
  updatedOn: '2026-12-14',
} as const;
