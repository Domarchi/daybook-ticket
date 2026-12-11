import { readLinkToken } from '../links';

const TOKEN = '0123456789abcdef'.repeat(4);

describe('enlaces personales', () => {
  it('saca el código de la invitación del enlace completo o del código solo', () => {
    expect(readLinkToken(`https://daybook-ticket.vercel.app/login?invite=${TOKEN}`, 'invite')).toBe(TOKEN);
    expect(readLinkToken(`  ${TOKEN}  `, 'invite')).toBe(TOKEN);
    expect(readLinkToken(`Hola Rosa: https://x.example/login?invite=${TOKEN} Vence mañana`, 'invite')).toBe(TOKEN);
  });

  it('lee el enlace para nueva contraseña y no confunde un tipo con otro', () => {
    expect(readLinkToken(`https://x.example/login?reset=1&token=${TOKEN}`, 'reset')).toBe(TOKEN);
    expect(readLinkToken(`https://x.example/login?reset=1&token=${TOKEN}`, 'invite')).toBeNull();
    expect(readLinkToken('https://x.example/login?invite=corto', 'invite')).toBeNull();
    expect(readLinkToken('', 'reset')).toBeNull();
  });
});
