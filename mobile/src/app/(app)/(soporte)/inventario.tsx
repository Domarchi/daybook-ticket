import { useRouter } from 'expo-router';
import { Laptop, Plus, Search } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { WorkspaceGate, inventorySchema, useLoad, useWorkspace, type InventoryItem } from '@/data';
import { EquipmentTile } from '@/features/equipment-icon';
import { fonts, radius, space, useTheme } from '@/theme';
import { Badge, Button, Chip, Empty, Notice, PageTitle, Screen, Txt } from '@/ui';

/** The web inventory's filters (lib/client-equipment-model.ts `EQUIPMENT_FILTERS`). */
const FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'assigned', label: 'Asignados' },
  { id: 'unassigned', label: 'Sin asignar' },
  { id: 'incomplete', label: 'Datos incompletos' },
  { id: 'archived', label: 'De baja' },
] as const;
type Filter = (typeof FILTERS)[number]['id'];

export default function InventoryTab() {
  return <WorkspaceGate>{() => <Inventory />}</WorkspaceGate>;
}

/** Every piece of equipment, searchable by ID, serial, model, company or person, as on the web. */
function Inventory() {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, revision } = useWorkspace();
  const [filter, setFilter] = useState<Filter>('all');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);

  const load = useCallback(
    async () =>
      (
        await request(`/api/equipment?filter=${filter}${query ? `&q=${encodeURIComponent(query)}` : ''}`, {
          schema: inventorySchema,
        })
      ).data,
    [request, filter, query],
  );
  const inventory = useLoad(load, revision);
  const items = inventory.data?.equipment ?? [];
  const waiting = inventory.data?.clientsWithoutEquipment.length ?? 0;

  return (
    <Screen onRefresh={inventory.reload}>
      <PageTitle
        title="Inventario"
        subtitle={
          waiting
            ? `${waiting === 1 ? '1 cliente' : `${waiting} clientes`} aún sin equipo asignado.`
            : 'Los equipos de cada empresa y a quién están asignados.'
        }
      />
      <Button
        label="Registrar equipo"
        icon={<Plus size={20} color={colors.actionText} />}
        onPress={() => router.push('/equipo/nuevo')}
      />
      <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Search size={20} color={colors.textMuted} />
        <TextInput
          accessibilityLabel="Buscar equipos"
          testID="campo-inventario"
          value={text}
          onChangeText={setText}
          placeholder="ID, serie, modelo, empresa o persona"
          placeholderTextColor={colors.textMuted}
          autoCorrect={false}
          autoCapitalize="none"
          maxFontSizeMultiplier={2}
          style={[styles.searchInput, { color: colors.text }]}
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
      >
        {FILTERS.map(item => (
          <Chip key={item.id} label={item.label} selected={filter === item.id} onPress={() => setFilter(item.id)} />
        ))}
      </ScrollView>
      {inventory.error && !inventory.data ? <Notice text={inventory.error} /> : null}
      <View style={styles.list}>
        {items.map(item => (
          <EquipmentRow key={item.id} item={item} onPress={() => router.push(`/equipo/${item.id}`)} />
        ))}
        {!items.length && !inventory.loading && !inventory.error ? (
          <Empty
            icon={<Laptop size={26} color={colors.brand} />}
            title={query ? 'Ningún equipo coincide' : 'No hay equipos aquí'}
            text={query ? 'Prueba con el ID de la etiqueta o con la serie.' : undefined}
          />
        ) : null}
      </View>
    </Screen>
  );
}

function EquipmentRow({ item, onPress }: { item: InventoryItem; onPress: () => void }) {
  const { colors } = useTheme();
  const who = item.assignedName ?? 'Sin asignar';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.assetTag ?? 'Sin etiqueta'}, ${item.category}. ${item.companyName ?? ''}. ${item.archived ? 'De baja' : who}.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.item,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <EquipmentTile category={item.category} size={44} />
      <View style={styles.text}>
        <Txt weight="mono" numberOfLines={1}>
          {item.assetTag ?? 'Sin etiqueta'}
        </Txt>
        <Txt variant="meta" color="textMuted" numberOfLines={1}>
          {[item.category, item.model, item.companyName].filter(Boolean).join(' · ')}
        </Txt>
        <View style={styles.badges}>
          {item.archived ? (
            <Badge label="De baja" tone="neutral" />
          ) : item.assignedMemberId ? (
            <Badge label={who} tone="success" />
          ) : (
            <Badge label="Sin asignar" tone="warning" />
          )}
          {!item.serial ? <Badge label="Falta la serie" tone="danger" /> : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  row: { gap: 8, paddingHorizontal: 20 },
  list: { gap: 10 },
  search: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  searchInput: { flex: 1, minHeight: 46, fontFamily: fonts.regular, fontSize: 16 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  text: { flex: 1, gap: 4 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
