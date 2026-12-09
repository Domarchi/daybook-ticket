import { contrast } from '../contrast';
import { colors, type ColorName, type Scheme } from '../tokens';

/** Every text-on-background pair the components use. WCAG AA asks 4.5:1 for normal text. */
const PAIRS: [ColorName, ColorName][] = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'surfaceRaised'],
  ['textSoft', 'bg'],
  ['textSoft', 'surfaceMuted'],
  ['textMuted', 'bg'],
  ['textMuted', 'surface'],
  ['textMuted', 'surfaceRaised'],
  ['actionText', 'action'],
  ['dangerActionText', 'dangerAction'],
  ['brand', 'bg'],
  ['brand', 'brandSoft'],
  ['info', 'infoSoft'],
  ['warning', 'warningSoft'],
  ['success', 'successSoft'],
  ['danger', 'dangerSoft'],
  ['danger', 'surfaceRaised'],
];

describe.each(['light', 'dark'] as Scheme[])('contraste en tema %s', scheme => {
  it.each(PAIRS)('%s sobre %s cumple 4.5:1', (ink, fill) => {
    expect(contrast(colors[scheme][ink], colors[scheme][fill])).toBeGreaterThanOrEqual(4.5);
  });
});

it('calcula el contraste extremo y rechaza colores mal escritos', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  expect(() => contrast('#fff', '#000000')).toThrow();
});
