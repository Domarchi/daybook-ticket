/**
 * The personal links Daybook hands out, read from whatever the person pasted: the whole link from the email or
 * WhatsApp (`…/login?invite=<64 hex>` or `…/login?reset=1&token=<64 hex>`) or only the code. Only the code is kept;
 * the address is never opened, so a pasted link to another site cannot do anything.
 */
const TOKEN = /^[a-f0-9]{64}$/;

export function readLinkToken(text: string, kind: 'invite' | 'reset'): string | null {
  const value = text.trim();
  if (TOKEN.test(value)) return value;
  const match = (
    kind === 'invite' ? /[?&]invite=([a-f0-9]{64})(?:[&#\s]|$)/ : /[?&]token=([a-f0-9]{64})(?:[&#\s]|$)/
  ).exec(value);
  return match ? match[1] : null;
}
