import { stageNeedsReason, stageOptions } from '@/data';

import { addDays } from '../fulfillment-staff';
import { NO_FILTERS, activeFilters, filterParams } from '../inbox-filters';
import { filterReplies } from '../saved-replies';
import { categoryNote } from '../ticket-actions';
import { describeValue } from '../ticket-activity';

jest.mock('expo-image', () => ({ Image: () => null }));

const people = {
  members: [
    {
      id: 'm1',
      name: 'Ana Agente',
      email: 'ana@example.test',
      role: 'agent' as const,
      status: 'active',
      customerCompanyId: null,
      phone: null,
      phoneConfirmedAt: null,
    },
  ],
  companies: [{ id: 'c1', name: 'Constructora Andes' }],
};

describe('etapas de un requerimiento', () => {
  it('avanza, vuelve solo de «Listo» a «En gestión» y no cambia una vez entregado', () => {
    expect(stageOptions('requested')).toEqual(['in_progress', 'ready', 'delivered', 'cancelled']);
    expect(stageOptions('ready')).toEqual(['in_progress', 'delivered', 'cancelled']);
    expect(stageOptions('delivered')).toEqual([]);
    expect(stageNeedsReason('ready', 'in_progress')).toBe(true);
    expect(stageNeedsReason('requested', 'cancelled')).toBe(true);
    expect(stageNeedsReason('requested', 'ready')).toBe(false);
  });

  it('suma días al calendario, cruzando meses y años', () => {
    expect(addDays('2026-12-10', 1)).toBe('2026-12-11');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
  });
});

describe('filtros de la bandeja', () => {
  it('manda solo los filtros activos y los cuenta', () => {
    expect(filterParams(NO_FILTERS)).toBe('');
    const filters = { ...NO_FILTERS, company: 'none', agent: 'm 1' };
    expect(filterParams(filters)).toBe('&company=none&agent=m%201');
    expect(activeFilters(filters)).toBe(2);
  });
});

describe('respuestas guardadas', () => {
  const replies = [
    { id: '1', title: 'Reinicio', category: 'Equipos', body: 'Mantén presionado el botón 15 segundos.' },
    { id: '2', title: 'Contraseña', category: 'Acceso', body: 'Te enviamos un enlace.' },
  ];
  it('busca en título, categoría y texto sin importar acentos', () => {
    expect(filterReplies(replies, '').length).toBe(2);
    expect(filterReplies(replies, 'contrasena').map(item => item.id)).toEqual(['2']);
    expect(filterReplies(replies, 'equipos').map(item => item.id)).toEqual(['1']);
    expect(filterReplies(replies, 'BOTÓN').map(item => item.id)).toEqual(['1']);
  });
});

describe('actividad del ticket', () => {
  it('escribe los valores como la web', () => {
    expect(describeValue({ action: 'status' }, 'resolved', people)).toBe('Solucionado');
    expect(describeValue({ action: 'priority' }, 'urgent', people)).toBe('Urgente');
    expect(describeValue({ action: 'assigneeMemberId' }, 'm1', people)).toBe('Ana Agente');
    expect(describeValue({ action: 'assigneeMemberId' }, null, people)).toBe('Sin asignar');
    expect(describeValue({ action: 'customerCompanyId' }, 'c1', people)).toBe('Constructora Andes');
    expect(
      describeValue(
        { action: 'fulfillment_delay' },
        JSON.stringify({ reason: 'out_of_stock', expectedOn: '2026-12-20', note: 'llega el lunes' }),
        people,
      ),
    ).toMatch(/^Retraso: Sin stock · nueva fecha .+ · llega el lunes$/);
    expect(
      describeValue({ action: 'fulfillment' }, JSON.stringify({ stage: 'delivered', assetTag: 'NB-1' }), people),
    ).toBe('Entregado · equipo NB-1');
  });

  it('dice de dónde salió la clasificación', () => {
    expect(categoryNote({ categorySource: 'manual', categoryConfidence: null })).toBe('Revisada por el equipo.');
    expect(categoryNote({ categorySource: 'bot', categoryConfidence: 'low' })).toMatch('poca certeza');
    expect(categoryNote({ categorySource: null, categoryConfidence: null })).toMatch('anterior');
  });
});
