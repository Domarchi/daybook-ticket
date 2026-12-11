import { assetTagProblem } from '@shared/asset-tag';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import {
  EQUIPMENT_KINDS,
  WorkspaceGate,
  inventorySchema,
  useLoad,
  useWorkspace,
  type EquipmentKind,
  type WorkspaceData,
} from '@/data';
import { ChoiceRow } from '@/features/form-parts';
import { space } from '@/theme';
import { Avatar, Button, Chip, Field, Header, Notice, Screen, Txt } from '@/ui';

const createdSchema = z.object({ id: z.string() }).passthrough();

export default function NewEquipment() {
  return <WorkspaceGate>{data => <Form data={data} />}</WorkspaceGate>;
}

/** Registering equipment, the web form: company, inventory ID, kind, serial, model and, optionally, its client. */
function Form({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { request, refresh } = useWorkspace();
  const [companyId, setCompanyId] = useState<string | null>(data.companies.length === 1 ? data.companies[0].id : null);
  const [assetTag, setAssetTag] = useState('');
  const [kind, setKind] = useState<EquipmentKind>('computer');
  const [serial, setSerial] = useState('');
  const [model, setModel] = useState('');
  const [assignee, setAssignee] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async () => (await request('/api/equipment?filter=all', { schema: inventorySchema })).data?.clients ?? [],
    [request],
  );
  const clients = useLoad(load);
  const candidates = (clients.data ?? []).filter(client => client.companyId === companyId);

  const problems = {
    company: !companyId ? 'Elige la empresa dueña del equipo.' : null,
    assetTag: assetTag.trim() ? assetTagProblem(assetTag) : 'Escribe el ID de la etiqueta de inventario.',
    serial: !serial.trim() ? 'Escribe el número de serie.' : null,
  };
  const shown = (key: keyof typeof problems) => (touched ? problems[key] : null);

  async function submit() {
    setTouched(true);
    setError(null);
    if (Object.values(problems).some(Boolean) || !companyId) return;
    setBusy(true);
    try {
      const result = await request('/api/equipment', {
        method: 'POST',
        body: {
          companyId,
          assetTag: assetTag.trim(),
          kind,
          serial: serial.trim(),
          model: model.trim(),
          ...(assignee ? { assignedMemberId: assignee } : {}),
        },
        schema: createdSchema,
      });
      await refresh();
      const id = result.data?.id;
      if (id) router.replace(`/equipo/${id}`);
      else router.back();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos registrar el equipo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Screen
        edges={['top', 'left', 'right', 'bottom']}
        top={<Header title="Registrar equipo" />}
        bottom={
          <View style={styles.bottom}>
            <Button label={busy ? 'Registrando' : 'Registrar'} busy={busy} onPress={() => void submit()} />
          </View>
        }
      >
        <View style={styles.group}>
          <Txt variant="meta" weight="semibold" color="textSoft">
            Empresa
          </Txt>
          <View style={styles.chips}>
            {data.companies.map(company => (
              <Chip
                key={company.id}
                label={company.name}
                selected={companyId === company.id}
                onPress={() => {
                  setCompanyId(company.id);
                  setAssignee(null);
                }}
              />
            ))}
          </View>
          {shown('company') ? (
            <Txt variant="meta" color="danger">
              {shown('company')}
            </Txt>
          ) : null}
        </View>
        <Field
          label="ID del equipo"
          hint="La etiqueta de inventario, por ejemplo NB-0231."
          testID="campo-id-equipo"
          value={assetTag}
          onChangeText={setAssetTag}
          error={shown('assetTag')}
          autoCapitalize="characters"
          autoCorrect={false}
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
          testID="campo-serie"
          value={serial}
          onChangeText={setSerial}
          error={shown('serial')}
          autoCapitalize="characters"
          autoCorrect={false}
        />
        <Field label="Marca y modelo (opcional)" value={model} onChangeText={setModel} />
        {companyId ? (
          <View style={styles.group}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              Asignar a (opcional)
            </Txt>
            <ChoiceRow title="Nadie por ahora" selected={assignee === null} onPress={() => setAssignee(null)} />
            {candidates.map(client => (
              <ChoiceRow
                key={client.id}
                icon={<Avatar name={client.name} size={32} />}
                title={client.name}
                detail={client.email}
                selected={assignee === client.id}
                onPress={() => setAssignee(client.id)}
              />
            ))}
          </View>
        ) : null}
        {error ? <Notice text={error} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  bottom: { paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
});
