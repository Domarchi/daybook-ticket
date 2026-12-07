import { parseInline, parseMarkdown } from '../markdown';

describe('parseInline', () => {
  it('reconoce negrita, énfasis y código', () => {
    expect(parseInline('Pulsa **Reiniciar** y espera *un minuto* o corre `ipconfig`.')).toEqual([
      { text: 'Pulsa ' },
      { text: 'Reiniciar', bold: true },
      { text: ' y espera ' },
      { text: 'un minuto', italic: true },
      { text: ' o corre ' },
      { text: 'ipconfig', code: true },
      { text: '.' },
    ]);
  });
  it('no confunde nombres con guion bajo ni asteriscos sueltos', () => {
    expect(parseInline('El archivo mi_reporte_final.xlsx pesa 2 * 3 MB')).toEqual([
      { text: 'El archivo mi_reporte_final.xlsx pesa 2 * 3 MB' },
    ]);
  });
  it('un enlace siempre muestra su dirección', () => {
    expect(parseInline('Mira [la guía](https://ejemplo.test/guia).')).toEqual([
      { text: 'Mira ' },
      { text: 'la guía (https://ejemplo.test/guia)' },
      { text: '.' },
    ]);
  });
});

describe('parseMarkdown', () => {
  it('separa párrafos, listas, títulos y citas', () => {
    const blocks = parseMarkdown(
      '# Pasos\nHola Rosa.\nPrueba esto:\n\n- Apaga\n- Enciende\n\n1. Uno\n2) Dos\n> lo que dijiste',
    );
    expect(blocks.map(block => [block.kind, block.marker, block.spans.map(span => span.text).join('')])).toEqual([
      ['heading', undefined, 'Pasos'],
      ['paragraph', undefined, 'Hola Rosa.\nPrueba esto:'],
      ['bullet', '•', 'Apaga'],
      ['bullet', '•', 'Enciende'],
      ['bullet', '1.', 'Uno'],
      ['bullet', '2.', 'Dos'],
      ['quote', undefined, 'lo que dijiste'],
    ]);
    expect(blocks[0].spans[0].bold).toBe(true);
  });
  it('un texto sin formato queda igual', () => {
    expect(parseMarkdown('Lo hice y sigue igual.')).toEqual([
      { kind: 'paragraph', spans: [{ text: 'Lo hice y sigue igual.' }] },
    ]);
  });
});
