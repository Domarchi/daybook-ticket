import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiError } from '@/api/client';
import type { Member } from '@/data';
import { ThemeProvider } from '@/theme';

import { ROLE_LABELS, accessState, canManage, matchPeople, memberRoleLabel, personDetail } from '../people/model';
import { Cancelled, useSensitive } from '../reauth';

const mockRequest = jest.fn();
jest.mock('@/data', () => ({ ...jest.requireActual('@/data'), useWorkspace: () => ({ request: mockRequest }) }));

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

describe('personas', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  it('distingue una invitación vencida de una pendiente', () => {
    expect(accessState(member({ status: 'invited', invitationExpiresAt: '2026-12-13T16:36:00Z' }), now)).toBe(
      'invited',
    );
    expect(accessState(member({ status: 'invited', invitationExpiresAt: '2026-12-09T16:36:00Z' }), now)).toBe(
      'expired',
    );
    expect(accessState(member({ status: 'revoked' }), now)).toBe('revoked');
    expect(accessState(member({}), now)).toBe('active');
  });

  it('solo propietarios y administradores gestionan accesos', () => {
    expect(canManage('owner')).toBe(true);
    expect(canManage('admin')).toBe(true);
    expect(canManage('agent')).toBe(false);
    expect(canManage('client')).toBe(false);
  });

  it('busca por nombre, correo o empresa y describe a cada persona', () => {
    const companies = [{ id: 'c1', name: 'Constructora Andes' }];
    const people = [
      member({ id: 'a', name: 'Rosa Fuentes', email: 'rosa@example.test', customerCompanyId: 'c1' }),
      member({ id: 'b', name: 'Ana Agente', email: 'ana@example.test', role: 'agent' }),
    ];
    expect(matchPeople(people, companies, 'andes').map(item => item.id)).toEqual(['a']);
    expect(matchPeople(people, companies, '').map(item => item.id)).toEqual(['b', 'a']);
    expect(personDetail(people[0], companies)).toBe('rosa@example.test · Constructora Andes');
    expect(personDetail(people[1], companies)).toBe('ana@example.test · Agente');
    expect(personDetail(member({ email: 'o@example.test', role: 'owner' }), companies)).toBe(
      'o@example.test · Admin de empresa (propietario)',
    );
    expect(
      personDetail(member({ email: 'g@example.test', customerCompanyId: 'c1', companyAccess: 'manager' }), companies),
    ).toBe('g@example.test · Constructora Andes · Usuario gestor de su empresa cliente');
  });

  it('nombra los perfiles con las palabras de la web, sin cambiar los roles', () => {
    expect(ROLE_LABELS).toEqual({
      owner: 'Admin de empresa (propietario)',
      admin: 'Admin de empresa',
      agent: 'Agente',
      client: 'Usuario',
    });
    expect(memberRoleLabel(member({ companyAccess: 'manager' }))).toBe('Usuario gestor de su empresa cliente');
    expect(memberRoleLabel(member({ companyAccess: 'own' }))).toBe('Usuario');
    expect(memberRoleLabel(member({ role: 'admin', companyAccess: 'manager' }))).toBe('Admin de empresa');
  });
});

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

/** A screen that runs one sensitive task and shows how it ended. */
function Probe({ task }: { task: () => Promise<string> }) {
  const { run, sheet } = useSensitive();
  const [result, setResult] = jest.requireActual<typeof import('react')>('react').useState('');
  return (
    <>
      <Text
        onPress={() =>
          void run(task).then(setResult, cause => setResult(cause instanceof Cancelled ? 'cancelada' : 'error'))
        }
      >
        Probar
      </Text>
      <Text>{result}</Text>
      {sheet}
    </>
  );
}

describe('verificar identidad para una acción sensible', () => {
  beforeEach(() => mockRequest.mockReset());

  it('ante un 428 pide la contraseña, la verifica y repite la acción', async () => {
    const task = jest
      .fn()
      .mockRejectedValueOnce(new ApiError(428, 'Verifica tu identidad.'))
      .mockResolvedValueOnce('hecho');
    mockRequest.mockResolvedValue({ data: { fresh: true }, etag: null, status: 200 });
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider scheme="light">
          <Probe task={task} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByText('Probar'));
    await fireEvent.changeText(screen.getByLabelText('Tu contraseña'), 'mi-clave');
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    await act(async () => {});
    expect(mockRequest).toHaveBeenCalledWith(
      '/api/security',
      expect.objectContaining({ method: 'POST', body: { action: 'reauthenticate', password: 'mi-clave' } }),
    );
    expect(task).toHaveBeenCalledTimes(2);
    expect(screen.getByText('hecho')).toBeTruthy();
  });

  it('si la persona cierra la verificación, la acción no ocurre y no se muestra un error', async () => {
    const task = jest.fn().mockRejectedValue(new ApiError(428, 'Verifica tu identidad.'));
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider scheme="light">
          <Probe task={task} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByText('Probar'));
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    await act(async () => {});
    expect(task).toHaveBeenCalledTimes(1);
    expect(screen.getByText('cancelada')).toBeTruthy();
  });
});

describe('verificar identidad con doble factor', () => {
  beforeEach(() => mockRequest.mockReset());

  it('después de la contraseña pide el código y solo entonces repite la acción', async () => {
    const task = jest
      .fn()
      .mockRejectedValueOnce(new ApiError(428, 'Verifica tu identidad.'))
      .mockResolvedValueOnce('hecho');
    mockRequest.mockImplementation(async (path: string, init?: { method?: string }) => ({
      data: path === '/api/security' ? { fresh: init?.method === 'POST' ? false : true } : null,
      etag: null,
      status: 200,
    }));
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider scheme="light">
          <Probe task={task} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByText('Probar'));
    await fireEvent.changeText(screen.getByLabelText('Tu contraseña'), 'mi-clave');
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    await act(async () => {});
    expect(task).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(screen.getByLabelText('Código de 6 dígitos'), '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    await act(async () => {});
    expect(mockRequest).toHaveBeenCalledWith(
      '/api/auth/two-factor/verify-totp',
      expect.objectContaining({ method: 'POST', body: { code: '123456' } }),
    );
    expect(task).toHaveBeenCalledTimes(2);
    expect(screen.getByText('hecho')).toBeTruthy();
  });
});
