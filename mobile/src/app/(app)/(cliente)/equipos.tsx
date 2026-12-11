import { Laptop } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  EQUIPMENT_KINDS,
  WorkspaceGate,
  equipmentListSchema,
  useLoad,
  useWorkspace,
  type Equipment,
  type EquipmentKind,
  type WorkspaceData,
} from '@/data';
import { EquipmentTile } from '@/features/equipment-icon';
import { space, useTheme } from '@/theme';
import { Button, Card, Chip, Empty, Field, Notice, PageTitle, Screen, Txt } from '@/ui';

export default function ClientEquipment() {
  return <WorkspaceGate>{data => <EquipmentScreen data={data} />}</WorkspaceGate>;
}

/** «Mis equipos»: what the person has assigned, the missing serial numbers, and registering their own. */
function EquipmentScreen({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const load = useCallback(
    async () => (await request('/api/equipment/mine', { schema: equipmentListSchema })).data?.equipment ?? [],
    [request],
  );
  const equipment = useLoad(load);
  const items = equipment.data ?? [];
  const hasCompany = Boolean(data.viewer.customerCompanyId);

  return (
    <Screen onRefresh={equipment.reload}>
      <PageTitle title="Mis equipos" subtitle="Lo que tienes asignado. Soporte lo ve cuando pides ayuda." />
      {equipment.error && !equipment.data ? <Notice text={equipment.error} /> : null}
      {items.map(item => (
        <EquipmentCard key={item.id} item={item} onSaved={equipment.reload} />
      ))}
      {!items.length && !equipment.loading && !equipment.error ? (
        hasCompany ? (
          <>
            <Empty
              icon={<Laptop size={26} color={colors.brand} />}
              title="Aún no tienes un equipo registrado"
              text="Regístralo con la etiqueta de inventario y el número de serie. Así soporte sabe con qué trabajas."
            />
            <RegisterForm onSaved={equipment.reload} />
          </>
        ) : (
          <Empty
            icon={<Laptop size={26} color={colors.brand} />}
            title="Tu cuenta aún no tiene una empresa"
            text="Pide a soporte que te asigne tu empresa para registrar tu equipo."
          />
        )
      ) : null}
    </Screen>
  );
}

function EquipmentCard({ item, onSaved }: { item: Equipment; onSaved: () => Promise<void> }) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const [serial, setSerial] = useState('');
  const [model, setModel] = useState(item.model ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!serial.trim()) {
      setError('Escribe el número de serie.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await request(`/api/equipment/mine/${item.id}`, {
        method: 'PATCH',
        body: { serial: serial.trim(), ...(model.trim() ? { model: model.trim() } : {}) },
      });
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar el número de serie.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={styles.card}>
      <View style={styles.cardTitle}>
        <EquipmentTile category={item.category} />
        <View style={styles.cardName}>
          <Txt variant="heading" weight="mono" selectable>
            {item.assetTag ?? 'Sin etiqueta'}
          </Txt>
          <Txt color="textMuted">{[item.category, item.model].filter(Boolean).join(' · ')}</Txt>
        </View>
      </View>
      {item.serial ? (
        <View
          style={[styles.detail, { borderTopColor: colors.borderSubtle }]}
          accessible
          accessibilityLabel={`Número de serie: ${item.serial}`}
        >
          <Txt variant="meta" color="textMuted">
            N° de serie
          </Txt>
          <Txt variant="meta" weight="mono" selectable>
            {item.serial}
          </Txt>
        </View>
      ) : (
        <View style={styles.form}>
          <Notice
            tone="info"
            text="Falta el número de serie de este equipo. Está en una etiqueta por debajo o por detrás."
          />
          <Field
            label="Número de serie"
            value={serial}
            onChangeText={setSerial}
            autoCapitalize="characters"
            autoCorrect={false}
            error={error}
            editable={!busy}
          />
          <Field label="Marca y modelo (opcional)" value={model} onChangeText={setModel} editable={!busy} />
          <Button label={busy ? 'Guardando' : 'Guardar'} busy={busy} onPress={() => void save()} />
        </View>
      )}
    </Card>
  );
}

function RegisterForm({ onSaved }: { onSaved: () => Promise<void> }) {
  const { request } = useWorkspace();
  const [assetTag, setAssetTag] = useState('');
  const [kind, setKind] = useState<EquipmentKind>('computer');
  const [serial, setSerial] = useState('');
  const [model, setModel] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setTouched(true);
    setError(null);
    if (!assetTag.trim() || !serial.trim()) return;
    setBusy(true);
    try {
      await request('/api/equipment/mine', {
        method: 'POST',
        body: {
          assetTag: assetTag.trim(),
          kind,
          serial: serial.trim(),
          ...(model.trim() ? { model: model.trim() } : {}),
        },
      });
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos registrar tu equipo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={styles.card}>
      <Txt variant="heading" weight="semibold" accessibilityRole="header">
        Registrar mi equipo
      </Txt>
      <Field
        label="ID del equipo"
        hint="La etiqueta de inventario, por ejemplo NB-0231."
        value={assetTag}
        onChangeText={setAssetTag}
        autoCapitalize="characters"
        autoCorrect={false}
        error={touched && !assetTag.trim() ? 'Escribe el ID que aparece en la etiqueta.' : null}
        editable={!busy}
      />
      <View style={styles.group}>
        <Txt variant="meta" weight="semibold" color="textSoft">
          Tipo
        </Txt>
        <View style={styles.chips}>
          {EQUIPMENT_KINDS.map(item => (
            <Chip key={item.id} label={item.label} selected={kind === item.id} onPress={() => setKind(item.id)} />
          ))}
        </View>
      </View>
      <Field
        label="Número de serie"
        value={serial}
        onChangeText={setSerial}
        autoCapitalize="characters"
        autoCorrect={false}
        error={touched && !serial.trim() ? 'Escribe el número de serie.' : null}
        editable={!busy}
      />
      <Field label="Marca y modelo (opcional)" value={model} onChangeText={setModel} editable={!busy} />
      {error ? <Notice text={error} /> : null}
      <Button label={busy ? 'Registrando' : 'Registrar equipo'} busy={busy} onPress={() => void save()} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space[3], padding: space[4] },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  cardName: { flex: 1, gap: 2 },
  detail: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space[3],
    paddingTop: space[3],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  form: { gap: space[3] },
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
