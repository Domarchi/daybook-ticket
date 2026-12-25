import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { WorkspaceData } from '@/data';
import { ThemeProvider } from '@/theme';

import { StaffNewTicket } from '../staff-new-ticket';

/**
 * F2 r3 (I-3): the team's form in the app starts on «Según el solicitante» and then sends no priority, so the server
 * derives it from the requester's category; a priority picked by hand is sent (and the server marks it «Manual»).
 * It checks the body of the real POST /api/tickets, not a helper.
 */
const mockRequest = jest.fn();
const mockRefresh = jest.fn(async () => {});
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, back: jest.fn(), canGoBack: () => true }),
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/attachments/use-attachments', () => ({
  useAttachments: () => ({
    photos: [],
    configured: true,
    error: null,
    uploading: false,
    full: false,
    blocked: false,
    takePhoto: async () => {},
    choosePhotos: async () => {},
    remove: async () => {},
    payload: () => ({}),
    reset: () => {},
  }),
}));
jest.mock('@/data', () => ({
  ...jest.requireActual('@/data'),
  useWorkspace: () => ({ request: mockRequest, refresh: mockRefresh }),
  // The id follows the content, as the real one does: another body is another operation, never a replay of the first.
  useOperationId: () => (content: string) => `op:${content}`,
}));

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const member = (id: string, name: string, role: 'agent' | 'client') => ({
  id,
  name,
  email: `${id}@example.test`,
  role,
  status: 'active',
  customerCompanyId: role === 'client' ? 'c1' : null,
  phone: null,
  phoneConfirmedAt: null,
});
const data = {
  workspaceId: 'daybook',
  workspaceName: 'Servicios Daybook',
  viewer: member('agente', 'Ana Agente', 'agent'),
  members: [member('agente', 'Ana Agente', 'agent'), member('rosa', 'Rosa Fuentes', 'client')],
  companies: [{ id: 'c1', name: 'Constructora Andes' }],
  settings: { brandName: null, departments: ['Soporte técnico'] },
  tickets: [],
  ticketCounts: { all: 0, active: 0, unassigned: 0, inProgress: 0, resolved: 0, closed: 0, mine: 0, overdue: 0 },
  alertsPage: { items: [], unreadCount: 0, nextCursor: null },
} as unknown as WorkspaceData;

async function open() {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider scheme="light">
        <StaffNewTicket data={data} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {});
}

async function fillFor(who: 'rosa' | 'other') {
  if (who === 'rosa') await fireEvent.press(screen.getByText('Rosa Fuentes'));
  else {
    await fireEvent.press(screen.getByText('Otra persona'));
    await fireEvent.changeText(screen.getByLabelText('Nombre'), 'Pedro Sin Cuenta');
    await fireEvent.changeText(screen.getByLabelText('Correo'), 'pedro@example.test');
  }
  await fireEvent.changeText(screen.getByLabelText('Asunto'), 'La impresora no imprime');
  await fireEvent.changeText(screen.getByLabelText('Descripción'), 'Desde esta mañana.');
}

/** Presses «Crear ticket» and returns the body of the POST /api/tickets it sent. */
async function submit(): Promise<Record<string, unknown>> {
  mockRequest.mockClear();
  await fireEvent.press(screen.getByRole('button', { name: 'Crear ticket' }));
  await act(async () => {});
  const posts = mockRequest.mock.calls.filter(([path]) => path === '/api/tickets');
  expect(posts).toHaveLength(1);
  expect(posts[0][1]).toEqual(expect.objectContaining({ method: 'POST' }));
  return posts[0][1].body as Record<string, unknown>;
}

describe('la prioridad al crear un ticket desde el personal', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockRequest.mockImplementation(async (path: string) => ({
      data: path === '/api/tickets' ? { ticket: { id: 9 } } : { equipment: [] },
      etag: null,
      status: path === '/api/tickets' ? 201 : 200,
    }));
    mockReplace.mockReset();
  });

  it('parte en «Según el solicitante», con la pista, y entonces no envía priority', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Según el solicitante', selected: true })).toBeTruthy();
    for (const word of ['Baja', 'Normal', 'Alta', 'Urgente'])
      expect(screen.getByRole('button', { name: word, selected: false })).toBeTruthy();
    await fillFor('rosa');
    expect(screen.getByText('Se calcula con la categoría del solicitante al crear el ticket.')).toBeTruthy();
    const body = await submit();
    expect('priority' in body).toBe(false);
    expect(body).toEqual(
      expect.objectContaining({
        requesterMemberId: 'rosa',
        subject: 'La impresora no imprime',
        department: 'Soporte técnico',
      }),
    );
    // The category is never part of what the app sends or keeps.
    expect(JSON.stringify(body)).not.toMatch(/tier/i);
    expect(mockReplace).toHaveBeenCalledWith('/atender/9');
  });

  it('si el agente elige una prioridad, la envía y la pista dice que queda como manual', async () => {
    await open();
    await fillFor('rosa');
    await fireEvent.press(screen.getByRole('button', { name: 'Alta' }));
    expect(screen.getByRole('button', { name: 'Alta', selected: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Según el solicitante', selected: false })).toBeTruthy();
    expect(screen.getByText('Elegida a mano: nacerá con prioridad Alta, marcada como «Manual».')).toBeTruthy();
    const body = await submit();
    expect(body.priority).toBe('high');
    expect(body.requesterMemberId).toBe('rosa');
  });

  it('elegir «Normal» también la envía: «Normal» a mano no es lo mismo que no elegir', async () => {
    await open();
    await fillFor('rosa');
    await fireEvent.press(screen.getByRole('button', { name: 'Normal' }));
    expect((await submit()).priority).toBe('normal');
  });

  it('volver a «Según el solicitante» deja de enviarla, y es otra operación', async () => {
    await open();
    await fillFor('rosa');
    await fireEvent.press(screen.getByRole('button', { name: 'Urgente' }));
    // The first attempt fails (no network): nothing was created.
    mockRequest.mockImplementationOnce(async () => {
      throw new Error('Sin conexión.');
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Crear ticket' }));
    await act(async () => {});
    const failed = mockRequest.mock.calls.find(([path]) => path === '/api/tickets')?.[1].body as Record<
      string,
      unknown
    >;
    expect(failed.priority).toBe('urgent');
    expect(screen.getByText('Sin conexión.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Según el solicitante' }));
    const body = await submit();
    expect('priority' in body).toBe(false);
    // A retry with another choice never reuses the id of the urgent one (the server would replay that answer).
    expect(body.operationId).not.toBe(failed.operationId);
  });

  it('sin cuenta vinculada la pista dice que nace Normal, y tampoco envía priority', async () => {
    await open();
    await fillFor('other');
    expect(screen.getByText('Sin cuenta vinculada: nacerá con prioridad Normal.')).toBeTruthy();
    const body = await submit();
    expect('priority' in body).toBe(false);
    expect(body).toEqual(
      expect.objectContaining({ requesterName: 'Pedro Sin Cuenta', requesterEmail: 'pedro@example.test' }),
    );
  });
});
