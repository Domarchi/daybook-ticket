import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { FAULT_GROUPS, PRIORITY_LABELS, type WorkspaceData } from '@/data';
import { space } from '@/theme';
import { Button, Chip, Sheet, Txt } from '@/ui';

/** The inbox's extra filters, the same ones as the web: company, who has it, priority and classification. */
export type InboxFilters = { company: string; agent: string; priority: string; category: string };
export const NO_FILTERS: InboxFilters = { company: 'all', agent: 'all', priority: 'all', category: 'all' };

/** How many filters are on, for the button that opens them. */
export function activeFilters(filters: InboxFilters): number {
  return Object.values(filters).filter(value => value !== 'all').length;
}

/** The search parameters the server reads (lib/ticket-search-query.ts); filters left on «all» are not sent. */
export function filterParams(filters: InboxFilters): string {
  return Object.entries(filters)
    .filter(([, value]) => value !== 'all')
    .map(([name, value]) => `&${name}=${encodeURIComponent(value)}`)
    .join('');
}

export function InboxFiltersSheet({
  visible,
  data,
  value,
  onChange,
  onClose,
}: {
  visible: boolean;
  data: WorkspaceData;
  value: InboxFilters;
  onChange: (value: InboxFilters) => void;
  onClose: () => void;
}) {
  const staff = data.members.filter(member => member.role !== 'client' && member.status === 'active');
  const set = (name: keyof InboxFilters, next: string) => onChange({ ...value, [name]: next });
  return (
    <Sheet
      visible={visible}
      title="Filtros"
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <View style={styles.fill}>
            <Button label="Limpiar" variant="secondary" onPress={() => onChange(NO_FILTERS)} />
          </View>
          <View style={styles.fill}>
            <Button label="Ver tickets" onPress={onClose} />
          </View>
        </View>
      }
    >
      <Group label="Empresa">
        <Chip label="Todas" selected={value.company === 'all'} onPress={() => set('company', 'all')} />
        <Chip label="Sin empresa" selected={value.company === 'none'} onPress={() => set('company', 'none')} />
        {data.companies.map(company => (
          <Chip
            key={company.id}
            label={company.name}
            selected={value.company === company.id}
            onPress={() => set('company', company.id)}
          />
        ))}
      </Group>
      <Group label="Responsable">
        <Chip label="Todos" selected={value.agent === 'all'} onPress={() => set('agent', 'all')} />
        <Chip label="Sin asignar" selected={value.agent === 'none'} onPress={() => set('agent', 'none')} />
        {staff.map(member => (
          <Chip
            key={member.id}
            label={member.id === data.viewer.id ? 'Yo' : member.name}
            selected={value.agent === member.id}
            onPress={() => set('agent', member.id)}
          />
        ))}
      </Group>
      <Group label="Prioridad">
        <Chip label="Todas" selected={value.priority === 'all'} onPress={() => set('priority', 'all')} />
        {(['urgent', 'high', 'normal', 'low'] as const).map(priority => (
          <Chip
            key={priority}
            label={PRIORITY_LABELS[priority]}
            selected={value.priority === priority}
            onPress={() => set('priority', priority)}
          />
        ))}
      </Group>
      <Group label="Clasificación">
        <Chip label="Todas" selected={value.category === 'all'} onPress={() => set('category', 'all')} />
        {FAULT_GROUPS.map(group => (
          <Chip
            key={group.id}
            label={group.label}
            selected={value.category === group.id}
            onPress={() => set('category', group.id)}
          />
        ))}
        <Chip
          label="Solo pedidos"
          selected={value.category === 'requests'}
          onPress={() => set('category', 'requests')}
        />
        <Chip
          label="Sin clasificar"
          selected={value.category === 'unclassified'}
          onPress={() => set('category', 'unclassified')}
        />
      </Group>
    </Sheet>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Txt variant="meta" weight="semibold" color="textSoft">
        {label}
      </Txt>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  footer: { flexDirection: 'row', gap: space[3] },
  fill: { flex: 1 },
});
