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

describe('pedir la eliminación de la cuenta', () => {
  const { deletionRequest } = jest.requireActual<typeof import('../delete-account')>('../delete-account');
  const viewer = {
    id: 'm1',
    name: 'Rosa Fuentes',
    email: 'rosa@example.test',
    role: 'client' as const,
    status: 'active',
    customerCompanyId: null,
    phone: null,
    phoneConfirmedAt: null,
  };
  it('dice qué se pide y de qué cuenta, con el motivo si lo hay', () => {
    expect(deletionRequest(viewer, '')).toEqual({
      subject: 'Eliminar mi cuenta',
      body: 'Pido eliminar mi cuenta de Daybook Ticket (rosa@example.test) y mis datos personales.\n\nSolicitud enviada desde la app.',
    });
    expect(deletionRequest(viewer, ' Ya no trabajo en la empresa ').body).toContain(
      'Motivo: Ya no trabajo en la empresa',
    );
  });
});
