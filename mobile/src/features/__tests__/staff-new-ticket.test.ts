import type { Member } from '@/data';

import { clientDetail, matchClients } from '../staff-new-ticket';

jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('@/attachments/use-attachments', () => ({ useAttachments: () => ({}) }));

const member = (change: Partial<Member>): Member => ({
  id: 'm',
  name: 'Nadie',
  email: 'nadie@example.test',
  role: 'client',
  status: 'active',
  customerCompanyId: null,
  phone: null,
  phoneConfirmedAt: null,
  ...change,
});
const companies = [{ id: 'c1', name: 'Constructora Andes' }];
const members = [
  member({ id: 'a', name: 'Rosa Fuentes', email: 'rosa@example.test', customerCompanyId: 'c1' }),
  member({ id: 'b', name: 'José Pérez', email: 'jose@example.test', status: 'invited' }),
  member({ id: 'c', name: 'Ana Agente', email: 'ana@example.test', role: 'agent' }),
  member({ id: 'd', name: 'Rodrigo Baja', email: 'rodrigo@example.test', status: 'disabled' }),
];

describe('buscar el cliente de un ticket nuevo', () => {
  it('lista solo clientes con cuenta activa o invitada, por nombre', () => {
    expect(matchClients(members, companies, '').map(item => item.id)).toEqual(['b', 'a']);
  });

  it('encuentra por nombre sin acentos, por correo y por empresa', () => {
    expect(matchClients(members, companies, 'jose').map(item => item.id)).toEqual(['b']);
    expect(matchClients(members, companies, 'rosa@').map(item => item.id)).toEqual(['a']);
    expect(matchClients(members, companies, 'andes rosa').map(item => item.id)).toEqual(['a']);
    expect(matchClients(members, companies, 'ana')).toEqual([]);
  });

  it('describe al cliente con su correo, su empresa y si aún no entra', () => {
    expect(clientDetail(members[0], companies)).toBe('rosa@example.test · Constructora Andes');
    expect(clientDetail(members[1], companies)).toBe('jose@example.test · invitación pendiente');
  });
});
