import { linkMessage } from '../../app/(app)/admin/enlaces';

jest.mock('@/data', () => ({ WorkspaceGate: () => null, useWorkspace: () => ({}) }));
jest.mock('@/features/reauth', () => ({ Cancelled: class {}, useSensitive: () => ({}) }));

describe('enlaces de invitación', () => {
  it('arma el mensaje para compartir: nombre, enlace y vencimiento', () => {
    const message = linkMessage('Rosa Fuentes', 'https://daybook.example/login?invite=abc', '2026-12-13T19:36:00Z');
    expect(message).toMatch(/^Hola Rosa, este es tu enlace personal/);
    expect(message).toContain('https://daybook.example/login?invite=abc');
    expect(message).toMatch(/sirve una sola vez\.$/);
  });
});
