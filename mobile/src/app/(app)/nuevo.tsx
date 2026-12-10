import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, Laptop, PackagePlus, Wrench } from 'lucide-react-native';
import { useCallback, useState, type ReactNode } from 'react';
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
import { useAttachments } from '@/attachments/use-attachments';
import { PhotoButtons, PhotoStrip } from '@/features/photo-tray';
import { radius, space, useTheme } from '@/theme';
import { Button, Chip, Field, Header, Notice, Screen, Txt } from '@/ui';

const createdSchema = z.object({ ticket: ticketSchema });

export default function NewTicket() {
  return <WorkspaceGate>{data => <Form data={data} />}</WorkspaceGate>;
}

/** A new request: a fault or question, or a requirement (something the person needs to be given). */
function Form({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const operationId = useOperationId();
  const departments = data.settings.departments;

  // The home shortcuts open this form already pointed at what the person chose.
  const params = useLocalSearchParams<{ tipo?: string; requerimiento?: string }>();
  const [kind, setKind] = useState<'fault' | 'requirement'>(params.tipo === 'requerimiento' ? 'requirement' : 'fault');
  const [requirement, setRequirement] = useState<RequirementId>(
    REQUIREMENTS.find(item => item.id === params.requerimiento)?.id ?? 'equipment',
  );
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
  const askEquipment = kind === 'fault' && mine.length > 0;
  const photos = useAttachments('request');

  const subjectError = touched && !subject.trim() ? 'Escribe en pocas palabras qué pasa.' : null;
  const bodyError = touched && !body.trim() ? 'Cuenta qué pasa para que podamos ayudarte.' : null;

  async function submit() {
    setTouched(true);
    setError(null);
    if (!subject.trim() || !body.trim()) return;
    if (photos.blocked) {
      setError(
        photos.uploading
          ? 'Espera a que terminen de subir las fotos.'
          : 'Una foto no se pudo subir. Quítala o vuelve a tomarla.',
      );
      return;
    }
    const payload = {
      subject: subject.trim(),
      body: body.trim(),
      bodyFormat: 'plain' as const,
      department,
      ...(kind === 'requirement' ? { requirement } : {}),
      ...(kind === 'fault' && chosen ? { assetId: chosen } : {}),
      ...photos.payload(),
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
            <Button
              label={busy ? 'Enviando' : photos.uploading ? 'Subiendo fotos' : 'Enviar ticket'}
              busy={busy}
              disabled={photos.uploading}
              onPress={() => void submit()}
            />
            <Txt variant="meta" color="textMuted" style={styles.center}>
              Solo tú y el equipo de soporte ven este ticket.
            </Txt>
          </View>
        }
      >
        <View style={styles.group}>
          <StepLabel step={1} label="¿Qué necesitas?" />
          <View style={styles.kinds}>
            <KindOption
              icon={<Wrench size={22} color={colors.brand} />}
              title="Una falla o consulta"
              hint="Algo no funciona o tienes una duda"
              selected={kind === 'fault'}
              onPress={() => setKind('fault')}
            />
            <KindOption
              icon={<PackagePlus size={22} color={colors.brand} />}
              title="Un requerimiento"
              hint="Un equipo, una cuenta o un permiso"
              selected={kind === 'requirement'}
              onPress={() => setKind('requirement')}
            />
          </View>
          {kind === 'requirement' ? (
            <View style={styles.chips} accessibilityLabel="¿Qué quieres pedir?">
              {REQUIREMENTS.map(item => (
                <Chip
                  key={item.id}
                  label={item.label}
                  selected={requirement === item.id}
                  onPress={() => setRequirement(item.id)}
                />
              ))}
            </View>
          ) : null}
        </View>

        {askEquipment ? (
          <View style={styles.group}>
            <StepLabel step={2} label="¿Sobre qué equipo?" />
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

        <View style={styles.group}>
          <StepLabel step={askEquipment ? 3 : 2} label="Cuéntanos" />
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
          <Field
            label="Descripción"
            testID="campo-descripcion"
            value={body}
            onChangeText={setBody}
            error={bodyError}
            placeholder={
              kind === 'requirement'
                ? 'Para qué lo necesitas y desde cuándo.'
                : 'Cuenta qué estabas haciendo y qué mensaje aparece.'
            }
            multiline
            maxLength={20000}
            editable={!busy}
          />
          <View style={styles.photos}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              Fotos (opcional)
            </Txt>
            <Txt variant="caption" color="textMuted">
              Una foto de la pantalla, del mensaje de error o del equipo ayuda a resolverlo antes.
            </Txt>
            <PhotoStrip controls={photos} />
            <PhotoButtons controls={photos} />
          </View>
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
        </View>
        {error ? <Notice text={error} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

/** The number and name of a part of the form, so the person sees how much is left. */
function StepLabel({ step, label }: { step: number; label: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.step} accessible accessibilityRole="header" accessibilityLabel={`Paso ${step}: ${label}`}>
      <View style={[styles.stepNumber, { backgroundColor: colors.action }]}>
        <Txt variant="caption" weight="bold" color="actionText">
          {step}
        </Txt>
      </View>
      <Txt weight="semibold">{label}</Txt>
    </View>
  );
}

/** One of the two kinds of request, as a tile with an icon: a radio button the size of a thumb. */
function KindOption({
  icon,
  title,
  hint,
  selected,
  onPress,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}. ${hint}`}
      onPress={onPress}
      style={[
        styles.kind,
        {
          backgroundColor: selected ? colors.brandSoft : colors.surface,
          borderColor: selected ? colors.action : colors.border,
        },
        selected && styles.optionSelected,
      ]}
    >
      <View style={styles.kindTop}>
        {icon}
        {selected ? <Check size={18} color={colors.text} /> : null}
      </View>
      <Txt variant="meta" weight="semibold">
        {title}
      </Txt>
      <Txt variant="caption" color="textMuted">
        {hint}
      </Txt>
    </Pressable>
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
  group: { gap: space[3] },
  photos: { gap: space[2] },
  step: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  stepNumber: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  kinds: { flexDirection: 'row', gap: space[3] },
  kind: { flex: 1, minHeight: 104, gap: 4, padding: space[3], borderWidth: 1, borderRadius: radius.card },
  kindTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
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
