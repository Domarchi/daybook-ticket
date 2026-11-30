/**
 * The contact phone of a client (launch, Phase 7): a Chilean mobile number, stored as «+56 9 XXXX XXXX». Pure: shared
 * by the invite form, the CSV import, the portal card and the API. Required when a client is invited; the person
 * confirms it (or corrects it) once, the next time they sign in.
 */

/** «+56 9 1234 5678», «56912345678», «9 1234 5678», «(+56) 9-1234-5678»: all the same number. */
export function normalizeContactPhone(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const compact = raw.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(compact)) return null;
  let digits = compact.replace('+', '');
  if (digits.length === 11 && digits.startsWith('56')) digits = digits.slice(2);
  else if (compact.startsWith('+')) return null;
  if (!/^9\d{8}$/.test(digits)) return null;
  return `+56 9 ${digits.slice(1, 5)} ${digits.slice(5)}`;
}

/** The message to show, or null when the number is a valid Chilean mobile. */
export function contactPhoneProblem(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return 'Indica el número de celular de contacto.';
  return normalizeContactPhone(raw)
    ? null
    : 'El celular debe ser chileno: 9 dígitos que empiezan con 9, por ejemplo +56 9 1234 5678.';
}

/** Whether the signed-in client still has to confirm their contact phone (shown once, at sign-in). */
export function contactPhoneNeedsConfirmation(member: { role: string; phoneConfirmedAt?: string | null }): boolean {
  return member.role === 'client' && !member.phoneConfirmedAt;
}

/** Ready to paste into a «tel:» link: «+56912345678». */
export function contactPhoneHref(phone: string): string {
  return `tel:${phone.replace(/\s/g, '')}`;
}
