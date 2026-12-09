import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text, type AppStateStatus } from 'react-native';

import { WorkspaceProvider, useWorkspace } from '..';

const viewer = { id: 'm1', name: 'Rosa Fuentes', email: 'rosa@example.test', role: 'client', status: 'active' };
const feed = {
  viewer,
  tickets: [],
  ticketCounts: { all: 0, active: 0, unassigned: 0, inProgress: 0, resolved: 0, closed: 0, mine: 0, overdue: 0 },
  alertsPage: { items: [], unreadCount: 0, nextCursor: null },
};
const workspace = {
  ...feed,
  workspaceId: 'daybook',
  workspaceName: 'Soporte',
  companies: [],
  members: [],
  settings: { brandName: 'Soporte', departments: ['Soporte técnico'] },
};

const mockRequest = jest.fn();
const mockRetry = jest.fn();
// One stable object, as the real session gives: the provider restarts its checks when these change.
const mockSession = {
  state: { status: 'signed-in', workspace: { id: 'daybook' } },
  api: { request: (...args: unknown[]) => mockRequest(...args) },
  retry: () => mockRetry(),
};
jest.mock('@/session', () => ({
  workspacePath: (path: string) => path,
  useSession: () => mockSession,
}));

function Probe() {
  const { data, offline } = useWorkspace();
  return <Text>{data ? `Hola, ${data.viewer.name}` : offline ? 'sin conexión' : 'cargando'}</Text>;
}

let emit: (status: AppStateStatus) => void = () => undefined;

beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset();
  mockRetry.mockReset();
  mockRequest.mockImplementation(async (path: string) =>
    path === '/api/workspace'
      ? { data: workspace, etag: null, status: 200 }
      : { data: null, etag: '"v1"', status: 304 },
  );
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => 'active' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    emit = listener as (status: AppStateStatus) => void;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('carga el espacio aunque Android avise «activa» antes de terminar la primera carga', async () => {
  await render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  // The phone reports the app as active again before the first timer has fired.
  await act(async () => {
    emit('active');
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
  await waitFor(() => expect(screen.getByText('Hola, Rosa Fuentes')).toBeTruthy());
  expect(mockRequest.mock.calls.every(([path]) => path === '/api/workspace')).toBe(true);
});

it('después pregunta solo por novedades, y deja de preguntar en segundo plano', async () => {
  await render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
  await waitFor(() => expect(screen.getByText('Hola, Rosa Fuentes')).toBeTruthy());
  await act(async () => {
    await jest.advanceTimersByTimeAsync(15_000);
  });
  expect(mockRequest.mock.calls.at(-1)?.[0]).toBe('/api/tickets/updates');
  const before = mockRequest.mock.calls.length;
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => 'background' });
  await act(async () => {
    emit('background');
    await jest.advanceTimersByTimeAsync(60_000);
  });
  expect(mockRequest.mock.calls.length).toBe(before);
});

it('una sesión rechazada devuelve a la entrada en vez de mostrar un error', async () => {
  const { ApiError } = jest.requireActual('@/api/client');
  mockRequest.mockImplementation(async () => {
    throw new ApiError(401, 'Inicia sesión para continuar.');
  });
  await render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
  expect(mockRetry).toHaveBeenCalledTimes(1);
});
