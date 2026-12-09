import { useRouter } from 'expo-router';
import { Check, Laptop } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import {
  REQUIREMENTS,
  WorkspaceGate,
  equipmentListSchema,
  ticketSchema,
  useLoad,
  useOperationId,
  useWorkspace,
  type Equipment,
  type RequirementId,
  type WorkspaceData,
} from '@/data';
import { radius, space, useTheme } from '@/theme';
import { Button, Chip, Field, Header, Notice, Screen, Txt } from '@/ui';

const createdSchema = z.object({ ticket: ticketSchema });

export default function NewTicket() {
  return <WorkspaceGate>{data => <Form data={data} />}</WorkspaceGate>;
}

/** A new request: a fault or question, or a requirement (something the person needs to be given). */
function Form({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { request, refresh } = useWorkspace();
  const operationId = useOperationId();
  const departments = data.settings.departments;

  const [kind, setKind] = useState<'fault' | 'requirement'>('fault');
  const [requirement, setRequirement] = useState<RequirementId>('equipment');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [department, setDepartment] = useState(departments[0] ?? '');
  const [assetId, setAssetId] = useState<string | null | undefined>(undefined);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadEquipment = useCallback(
    async () => (await request('/api/equipment/mine', { schema: equipmentListSchema })).data?.equipment ?? [],
    [request],
  );
  const equipment = useLoad(loadEquipment);
  const mine = equipment.data ?? [];
  // With a single piece of equipment it starts selected: most requests are about it.
  const chosen = assetId === undefined ? (mine.length === 1 ? mine[0].id : null) : assetId;

  const subjectError = touched && !subject.trim() ? 'Escribe en pocas palabras qué pasa.' : null;
  const bodyError = touched && !body.trim() ? 'Cuenta qué pasa para que podamos ayudarte.' : null;

  async function submit() {
    setTouched(true);
    setError(null);
    if (!subject.trim() || !body.trim()) return;
    const payload = {
      subject: subject.trim(),
      body: body.trim(),
      bodyFormat: 'plain' as const,
      department,
      ...(kind === 'requirement' ? { requirement } : {}),
      ...(kind === 'fault' && chosen ? { assetId: chosen } : {}),
    };
    setBusy(true);
    try {
      const result = await request('/api/tickets', {
        method: 'POST',
        body: { ...payload, operationId: operationId(JSON.stringify(payload)) },
        schema: createdSchema,
      });
      await refresh();
      if (result.data) router.replace(`/ticket/${result.data.ticket.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos crear tu ticket.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Screen
        edges={['top', 'left', 'right', 'bottom']}
        top={<Header title="Nuevo ticket" />}
        bottom={
          <View style={styles.bottom}>
            <Button label={busy ? 'Enviando' : 'Enviar ticket'} busy={busy} onPress={() => void submit()} />
            <Txt variant="meta" color="textMuted" style={styles.center}>
              Solo tú y el equipo de soporte ven este ticket.
            </Txt>
          </View>
        }
      >
        <View style={styles.group}>
          <Txt variant="meta" weight="semibold" color="textSoft">
            ¿Qué necesitas?
          </Txt>
          <View style={styles.chips}>
            <Chip label="Una falla o consulta" selected={kind === 'fault'} onPress={() => setKind('fault')} />
            <Chip label="Un requerimiento" selected={kind === 'requirement'} onPress={() => setKind('requirement')} />
          </View>
        </View>

        {kind === 'requirement' ? (
          <View style={styles.group}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              ¿Qué quieres pedir?
            </Txt>
            <View style={styles.chips}>
              {REQUIREMENTS.map(item => (
                <Chip
                  key={item.id}
                  label={item.label}
                  selected={requirement === item.id}
                  onPress={() => setRequirement(item.id)}
                />
              ))}
            </View>
          </View>
        ) : null}

        <Field
          label={kind === 'requirement' ? '¿Qué necesitas?' : '¿Qué pasa?'}
          testID="campo-asunto"
          value={subject}
          onChangeText={setSubject}
          error={subjectError}
          placeholder={kind === 'requirement' ? 'Ej.: Un segundo monitor' : 'Ej.: El notebook no enciende'}
          maxLength={160}
          returnKeyType="next"
          editable={!busy}
        />

        {kind === 'fault' && mine.length ? (
          <View style={styles.group}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              ¿Sobre qué equipo?
            </Txt>
            {mine.map(item => (
              <EquipmentOption
                key={item.id}
                item={item}
                selected={chosen === item.id}
                onPress={() => setAssetId(item.id)}
              />
            ))}
            <EquipmentOption item={null} selected={chosen === null} onPress={() => setAssetId(null)} />
          </View>
        ) : null}

        {departments.length > 1 ? (
          <View style={styles.group}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              Área
            </Txt>
            <View style={styles.chips}>
              {departments.map(item => (
                <Chip key={item} label={item} selected={department === item} onPress={() => setDepartment(item)} />
              ))}
            </View>
          </View>
        ) : null}

        <Field
          label="Descripción"
          testID="campo-descripcion"
          value={body}
          onChangeText={setBody}
          error={bodyError}
          placeholder="Cuenta qué estabas haciendo y qué mensaje aparece."
          multiline
          maxLength={20000}
          editable={!busy}
        />
        {error ? <Notice text={error} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function EquipmentOption({
  item,
  selected,
  onPress,
}: {
  item: Equipment | null;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const title = item ? [item.assetTag, item.category].filter(Boolean).join(' · ') : 'No es sobre un equipo';
  const detail = item ? item.model || item.name : 'Una cuenta, una carpeta o una aplicación';
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}. ${detail}`}
      onPress={onPress}
      style={[
        styles.option,
        { backgroundColor: colors.surface, borderColor: selected ? colors.action : colors.border },
        selected && styles.optionSelected,
      ]}
    >
      <Laptop size={20} color={item ? colors.textMuted : 'transparent'} />
      <View style={styles.optionText}>
        <Txt weight="semibold">{title}</Txt>
        <Txt variant="meta" color="textMuted">
          {detail}
        </Txt>
      </View>
      {selected ? <Check size={20} color={colors.success} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  option: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingVertical: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  optionSelected: { borderWidth: 2 },
  optionText: { flex: 1 },
  bottom: { gap: space[2], paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
  center: { textAlign: 'center' },
});
