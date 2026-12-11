import { Plus, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { WorkspaceGate, useWorkspace, type WorkspaceData } from '@/data';
import { canManage } from '@/features/people/model';
import { Cancelled, useSensitive } from '@/features/reauth';
import { radius, space, useTheme } from '@/theme';
import { Button, Chip, Field, Header, Notice, Screen, SectionLabel, Txt } from '@/ui';

export default function SettingsScreen() {
  return <WorkspaceGate>{data => <Form data={data} />}</WorkspaceGate>;
}

/** «Ajustes del espacio → General» of the web: the name, its tagline, the departments and who gets the alerts. */
function Form({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const sensitive = useSensitive();
  const settings = data.settings;
  const staff = data.members.filter(member => member.role !== 'client' && member.status === 'active');
  const ownSpace = data.workspaceId === 'daybook';
  const [brandName, setBrandName] = useState(settings.brandName ?? '');
  const [tagline, setTagline] = useState(settings.tagline ?? '');
  const [departments, setDepartments] = useState<string[]>(settings.departments);
  const [newDepartment, setNewDepartment] = useState('');
  const [recipients, setRecipients] = useState<string[]>(settings.notificationMemberIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!canManage(data.viewer.role))
    return (
      <Screen top={<Header title="Ajustes del espacio" />}>
        <Notice text="Los ajustes del espacio son para administradores." />
      </Screen>
    );

  function addDepartment() {
    const name = newDepartment.trim();
    if (!name || departments.some(item => item.toLowerCase() === name.toLowerCase())) return;
    setDepartments([...departments, name]);
    setNewDepartment('');
  }

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sensitive.run(() =>
        request('/api/settings', {
          method: 'PATCH',
          body: {
            ...(ownSpace && brandName.trim() ? { brandName: brandName.trim() } : {}),
            tagline: tagline.trim(),
            departments,
            notificationMemberIds: recipients,
          },
        }),
      );
      await refresh();
      setNotice('Ajustes guardados.');
    } catch (cause) {
      if (!(cause instanceof Cancelled))
        setError(cause instanceof Error ? cause.message : 'No pudimos guardar los ajustes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Ajustes del espacio" />}
      bottom={
        <View style={styles.bottom}>
          <Button
            label={busy ? 'Guardando' : 'Guardar'}
            busy={busy}
            disabled={!departments.length}
            onPress={() => void save()}
          />
        </View>
      }
    >
      {notice ? <Notice tone="info" text={notice} /> : null}
      {error ? <Notice text={error} /> : null}
      <View style={styles.group}>
        <SectionLabel label="Identidad" />
        {ownSpace ? <Field label="Nombre" value={brandName} onChangeText={setBrandName} maxLength={160} /> : null}
        <Field label="Frase (opcional)" value={tagline} onChangeText={setTagline} maxLength={200} />
      </View>
      <View style={styles.group}>
        <SectionLabel label="Departamentos" count={departments.length} />
        <Txt variant="meta" color="textMuted">
          Los tickets se clasifican por departamento. Quitar uno no cambia los tickets que ya lo tienen.
        </Txt>
        {departments.map(item => (
          <View
            key={item}
            style={[styles.department, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceRaised }]}
          >
            <Txt style={styles.fill}>{item}</Txt>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Quitar ${item}`}
              hitSlop={10}
              disabled={departments.length === 1}
              onPress={() => setDepartments(departments.filter(entry => entry !== item))}
            >
              <X size={20} color={departments.length === 1 ? colors.border : colors.textMuted} />
            </Pressable>
          </View>
        ))}
        <View style={styles.add}>
          <View style={styles.fill}>
            <Field
              label="Nuevo departamento"
              value={newDepartment}
              onChangeText={setNewDepartment}
              maxLength={160}
              onSubmitEditing={addDepartment}
            />
          </View>
          <Button
            label="Agregar"
            variant="secondary"
            icon={<Plus size={18} color={colors.text} />}
            disabled={!newDepartment.trim()}
            onPress={addDepartment}
          />
        </View>
      </View>
      <View style={styles.group}>
        <SectionLabel label="Responsables de los avisos" count={recipients.length} />
        <Txt variant="meta" color="textMuted">
          Reciben los avisos de tickets nuevos del espacio.
        </Txt>
        <View style={styles.chips}>
          {staff.map(member => {
            const selected = recipients.includes(member.id);
            return (
              <Chip
                key={member.id}
                label={member.name}
                selected={selected}
                onPress={() =>
                  setRecipients(selected ? recipients.filter(id => id !== member.id) : [...recipients, member.id])
                }
              />
            );
          })}
        </View>
      </View>
      {sensitive.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  department: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  add: { flexDirection: 'row', alignItems: 'flex-end', gap: space[2] },
  bottom: { paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
});
