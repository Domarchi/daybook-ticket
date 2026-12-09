import { ago, clock, dayLabel, longDate } from '../time';

const at = (iso: string) => new Date(iso);
const NOW = at('2026-12-06T15:30:00');

describe('ago', () => {
  it('habla como una persona según cuánto pasó', () => {
    expect(ago('2026-12-06T15:29:40', NOW)).toBe('ahora');
    expect(ago('2026-12-06T15:10:00', NOW)).toBe('hace 20 min');
    expect(ago('2026-12-06T12:10:00', NOW)).toBe('hace 3 h');
    expect(ago('2026-12-05T17:42:00', NOW)).toBe('Ayer, 17:42');
    expect(ago('2026-11-28T09:00:00', NOW)).toBe('28 nov');
    expect(ago('2025-11-28T09:00:00', NOW)).toBe('28 nov 2025');
  });
});

it('dayLabel separa hoy, ayer y fechas', () => {
  expect(dayLabel('2026-12-06T00:05:00', NOW)).toBe('Hoy');
  expect(dayLabel('2026-12-05T23:55:00', NOW)).toBe('Ayer');
  expect(dayLabel('2026-12-01T10:00:00', NOW)).toBe('1 dic');
});

it('clock y longDate dan la hora de 24 h y la fecha en palabras', () => {
  expect(clock('2026-12-06T09:04:00')).toBe('09:04');
  expect(longDate('2026-12-06')).toBe('6 de diciembre');
});

describe('due', () => {
  const { due } = jest.requireActual('../time') as typeof import('../time');
  it('marca como urgente lo vencido y lo que vence en menos de una hora', () => {
    expect(due('2026-12-06T16:10:00', NOW)).toEqual({ text: 'Vence en 40 min', urgent: true });
    expect(due('2026-12-06T13:30:00', NOW)).toEqual({ text: 'Vencido hace 2 h', urgent: true });
    expect(due('2026-12-03T15:30:00', NOW)).toEqual({ text: 'Vencido hace 3 d', urgent: true });
  });
  it('dice cuándo vence lo que todavía tiene tiempo', () => {
    expect(due('2026-12-06T19:10:00', NOW)).toEqual({ text: 'Vence en 3 h', urgent: false });
    expect(due('2026-12-07T12:00:00', NOW)).toEqual({ text: 'Vence mañana, 12:00', urgent: false });
    expect(due('2026-12-09T12:00:00', NOW)).toEqual({ text: 'Vence el 9 dic', urgent: false });
  });
});
