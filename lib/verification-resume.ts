import { safeTicketReturnPath } from './return-path';

/**
 * Where to go back once the person confirms their identity. Only a page opened with an explicit `return_to`
 * (an action that answered 428 sends the tab there) resumes; opening «Seguridad» by hand never redirects. The
 * path goes through the same allow-list as every other return, so it can only point inside this app.
 */
export function verificationResumePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  const safe = safeTicketReturnPath(raw);
  return safe === '/' && raw !== '/' ? null : safe;
}

/**
 * The invitation form is lost when an action has to stop for identity verification. Its text fields are kept in
 * this tab's session storage for a short while, so the person comes back to a filled form and only has to press
 * «Crear invitación» again. Nothing secret is in this form; the request is never resent on its own.
 */
export const INVITE_DRAFT_KEY = 'daybook.access.invite-draft.v1';
export const INVITE_DRAFT_TTL_MS = 15 * 60 * 1000;
export const INVITE_DRAFT_FIELDS = [
  'name',
  'email',
  'role',
  'customerCompanyId',
  'phone',
  'assetTag',
  'equipmentKind',
  'serial',
  'model',
  // F1: job title, area and category of a user account.
  'jobTitle',
  'areaId',
  'userTier',
] as const;
export type InviteDraft = Partial<Record<(typeof INVITE_DRAFT_FIELDS)[number], string>>;
type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function encodeInviteDraft(values: Record<string, unknown>, now: number): string | null {
  const draft: InviteDraft = {};
  for (const field of INVITE_DRAFT_FIELDS) {
    const value = values[field];
    if (typeof value === 'string' && value.trim()) draft[field] = value.slice(0, 254);
  }
  return Object.keys(draft).length ? JSON.stringify({ savedAt: now, draft }) : null;
}

export function decodeInviteDraft(raw: string | null, now: number): InviteDraft | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const { savedAt, draft } = value as { savedAt?: unknown; draft?: unknown };
    if (typeof savedAt !== 'number' || now - savedAt < 0 || now - savedAt > INVITE_DRAFT_TTL_MS) return null;
    if (!draft || typeof draft !== 'object') return null;
    const result: InviteDraft = {};
    for (const field of INVITE_DRAFT_FIELDS) {
      const item = (draft as Record<string, unknown>)[field];
      if (typeof item === 'string') result[field] = item.slice(0, 254);
    }
    return Object.keys(result).length ? result : null;
  } catch {
    return null;
  }
}

export function saveInviteDraft(
  storage: DraftStorage | null,
  key: string,
  values: Record<string, unknown>,
  now: number,
) {
  const encoded = encodeInviteDraft(values, now);
  try {
    if (encoded) storage?.setItem(key, encoded);
    else storage?.removeItem(key);
  } catch {
    /* Without storage the form simply starts empty again. */
  }
}

export function readInviteDraft(storage: DraftStorage | null, key: string, now: number): InviteDraft | null {
  try {
    const draft = decodeInviteDraft(storage?.getItem(key) ?? null, now);
    if (!draft) storage?.removeItem(key);
    return draft;
  } catch {
    return null;
  }
}

export function clearInviteDraft(storage: DraftStorage | null, key: string) {
  try {
    storage?.removeItem(key);
  } catch {
    /* Optional storage. */
  }
}

export function sessionDraftStorage(): DraftStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
