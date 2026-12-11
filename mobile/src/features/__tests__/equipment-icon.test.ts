import { HardDrive, Laptop, Printer } from 'lucide-react-native';

import { EQUIPMENT_KINDS } from '@/data/labels';

import { equipmentIcon } from '../equipment-icon';

describe('equipmentIcon', () => {
  it('dibuja cada tipo de equipo y usa uno genérico para lo desconocido', () => {
    expect(equipmentIcon('Computador')).toBe(Laptop);
    expect(equipmentIcon('Impresora')).toBe(Printer);
    expect(equipmentIcon('Proyector')).toBe(HardDrive);
  });

  it('tiene un dibujo propio para cada tipo de la lista, salvo «Otro»', () => {
    for (const kind of EQUIPMENT_KINDS.filter(item => item.id !== 'other_device'))
      expect(equipmentIcon(kind.label)).not.toBe(HardDrive);
  });
});
