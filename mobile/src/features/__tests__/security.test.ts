import { findArticles } from '../../app/(app)/ayuda';
import { groupKey, isPhoneSession, totpSecret } from '../security/model';

jest.mock('@/data', () => ({ WorkspaceGate: () => null }));

describe('seguridad', () => {
  it('saca la clave del enlace del autenticador y la agrupa para leerla', () => {
    const uri = 'otpauth://totp/Daybook%20Ticket:rosa@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Daybook%20Ticket';
    expect(totpSecret(uri)).toBe('JBSWY3DPEHPK3PXP');
    expect(groupKey('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(totpSecret('otpauth://totp/x')).toBe('');
  });

  it('distingue un teléfono de un computador', () => {
    expect(isPhoneSession('Chrome · Android')).toBe(true);
    expect(isPhoneSession('Safari · iOS')).toBe(true);
    expect(isPhoneSession('Chrome · Windows')).toBe(false);
  });
});

describe('centro de ayuda', () => {
  const articles = [
    { id: 1, title: 'Cómo conectar la VPN', category: 'Conectividad', body: 'Abre FortiClient…', updatedAt: '' },
    { id: 2, title: 'Restablecer contraseña', category: 'Acceso', body: 'Pide un enlace a soporte.', updatedAt: '' },
  ];
  it('busca en título, categoría y texto sin acentos', () => {
    expect(findArticles(articles, '').length).toBe(2);
    expect(findArticles(articles, 'como vpn').map(item => item.id)).toEqual([1]);
    expect(findArticles(articles, 'ACCESO').map(item => item.id)).toEqual([2]);
    expect(findArticles(articles, 'impresora')).toEqual([]);
  });
});
