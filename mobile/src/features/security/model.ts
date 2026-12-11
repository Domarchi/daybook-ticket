/** The setup key inside an authenticator link (`otpauth://totp/…?secret=…`), to type it by hand. */
export function totpSecret(uri: string): string {
  const match = /[?&]secret=([^&]+)/i.exec(uri);
  return match ? decodeURIComponent(match[1]) : '';
}

/** «ABCD EFGH IJKL»: a long key in groups of four, easier to copy by eye. */
export function groupKey(key: string): string {
  return key.replace(/(.{4})/g, '$1 ').trim();
}

/** Whether a session label names a phone (the app, or a phone browser) rather than a computer. */
export function isPhoneSession(label: string): boolean {
  return /android|ios|iphone/i.test(label);
}
