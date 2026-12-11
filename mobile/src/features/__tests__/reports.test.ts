import { days, hours, percent, periodFrom } from '../reports/format';

describe('cifras de los informes', () => {
  it('escribe tiempos como la web', () => {
    expect(hours(null)).toBe('—');
    expect(hours(0.25)).toBe('15 min');
    expect(hours(3.5)).toBe('3,5 h');
    expect(hours(72)).toBe('3 días');
    expect(days(1)).toBe('1 día');
    expect(days(2.25)).toBe('2,3 días');
    expect(percent(87.6)).toBe('88%');
    expect(percent(null)).toBe('—');
  });

  it('calcula el primer día de un período que termina hoy', () => {
    const now = new Date(2026, 11, 11, 9, 0);
    expect(periodFrom(7, now)).toBe('2026-12-05');
    expect(periodFrom(30, now)).toBe('2026-11-12');
    expect(periodFrom(1, now)).toBe('2026-12-11');
  });
});
