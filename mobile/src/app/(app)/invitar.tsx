import { assetTagProblem } from '@shared/asset-tag';
import { contactPhoneProblem } from '@shared/contact-phone';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MailCheck, Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Share, StyleSheet, View } from 'react-native';

import {
  EQUIPMENT_KINDS,
  WorkspaceGate,
  invitedSchema,
  useWorkspace,
  type EquipmentKind,
  type WorkspaceData,
} from '@/data';
import { Cancelled, useSensitive } from '@/features/reauth';
import { ROLE_LABELS, canManage } from '@/features/people/model';
import { space, useTheme } from '@/theme';
import { Button, Chip, Empty, Field, Header, Notice, Screen, Txt } from '@/ui';

export default function Invite() {
  return <WorkspaceGate>{data => <InviteForm data={data} />}</WorkspaceGate>;
}

/**
 * Inviting someone, the same rules as the web: a client needs a company and a contact mobile, and may come with
 * their equipment; the team gets a role (only the owner names administrators). Daybook sends the invitation email.
 */
function InviteForm({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const sensitive = useSensitive();
  const params = useLocalSearchParams<{ rol?: string }>();
  const client = params.rol !== 'agent';
  const owner = data.viewer.role === 'owner';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'agent' | 'admin'>('agent');
  const [assetTag, setAssetTag] = useState('');
  const [kind, setKind] = useState<EquipmentKind>('computer');
  const [serial, setSerial] = useState('');
  const [model, setModel] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; url: string | null } | null>(null);

  if (!canManage(data.viewer.role))
    return (
      <Screen top={<Header title="Invitar" />}>
        <Notice text="Solo los administradores pueden invitar personas." />
      </Screen>
    );

  const emailValid = /^\S+@\S+\.\S+$/.test(email.trim());
  const withEquipment = Boolean(assetTag.trim() || serial.trim());
  const problems = {
    name: !name.trim() ? 'Escribe su nombre.' : null,
    email: !emailValid ? 'Escribe un correo válido.' : null,
    company: client && !companyId ? 'Elige su empresa.' : null,
    phone: client ? contactPhoneProblem(phone) : null,
    assetTag:
      client && withEquipment
        ? assetTag.trim()
          ? assetTagProblem(assetTag)
          : 'Escribe el ID del equipo o deja ambos en blanco.'
        : null,
    serial: client && withEquipment && !serial.trim() ? 'Escribe la serie o deja ambos en blanco.' : null,
  };
  const shown = (key: keyof typeof problems) => (touched ? problems[key] : null);

  async function submit() {
    setTouched(true);
    setError(null);
    if (Object.values(problems).some(Boolean)) return;
    const body = client
      ? {
          name: name.trim(),
          email: email.trim(),
          role: 'client' as const,
          customerCompanyId: companyId,
          phone: phone.trim(),
          ...(withEquipment
            ? { equipment: { assetTag: assetTag.trim(), kind, serial: serial.trim(), model: model.trim() } }
            : {}),
        }
      : { name: name.trim(), email: email.trim(), role };
    setBusy(true);
    try {
      const result = await sensitive.run(() =>
        request('/api/members', { method: 'POST', body, schema: invitedSchema }),
      );
      await refresh();
      setSent({ email: email.trim(), url: result.data?.invitationUrl ?? null });
    } catch (cause) {
      if (!(cause instanceof Cancelled))
        setError(cause instanceof Error ? cause.message : 'No pudimos crear la invitación.');
    } finally {
      setBusy(false);
    }
  }

  if (sent)
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']} top={<Header title="Invitación creada" />}>
        <Empty
          icon={<MailCheck size={26} color={colors.brand} />}
          title={`Le enviamos la invitación a ${sent.email}`}
          text="El enlace vale por 72 horas y sirve una sola vez. Si no le llega el correo, compártelo tú por otro medio."
          action={
            <View style={styles.actions}>
              {sent.url ? (
                <Button
                  label="Compartir enlace"
                  variant="secondary"
                  icon={<Share2 size={20} color={colors.text} />}
                  onPress={() =>
                    void Share.share({ message: `Tu invitación a Daybook Ticket: ${sent.url}` }).catch(() => undefined)
                  }
                />
              ) : null}
              <Button label="Listo" onPress={() => router.back()} />
            </View>
          }
        />
      </Screen>
    );

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Screen
        edges={['top', 'left', 'right', 'bottom']}
        top={<Header title={client ? 'Invitar cliente' : 'Invitar al equipo'} />}
        bottom={
          <View style={styles.bottom}>
            <Button label={busy ? 'Invitando' : 'Enviar invitación'} busy={busy} onPress={() => void submit()} />
            <Txt variant="meta" color="textMuted" style={styles.center}>
              Daybook le enviará un correo con su enlace para activar la cuenta.
            </Txt>
          </View>
        }
      >
        <Field label="Nombre" testID="campo-nombre" value={name} onChangeText={setName} error={shown('name')} />
        <Field
          label="Correo"
          testID="campo-correo-invitado"
          value={email}
          onChangeText={setEmail}
          error={shown('email')}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
        {client ? (
          <>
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
                    onPress={() => setCompanyId(company.id)}
                  />
                ))}
              </View>
              {shown('company') ? (
                <Txt variant="meta" color="danger">
                  {shown('company')}
                </Txt>
              ) : null}
              {!data.companies.length ? (
                <Txt variant="meta" color="textMuted">
                  Primero crea la empresa en Personas → Empresas.
                </Txt>
              ) : null}
            </View>
            <Field
              label="Celular"
              testID="campo-celular"
              value={phone}
              onChangeText={setPhone}
              error={shown('phone')}
              keyboardType="phone-pad"
              placeholder="+56 9 1234 5678"
            />
            <View style={styles.group}>
              <Txt weight="semibold">Su equipo (opcional)</Txt>
              <Txt variant="meta" color="textMuted">
                Si no los tienes, déjalos en blanco: la persona registra su equipo la primera vez que entra.
              </Txt>
              <Field
                label="ID del equipo"
                value={assetTag}
                onChangeText={setAssetTag}
                error={shown('assetTag')}
                autoCapitalize="characters"
                autoCorrect={false}
              />
              <View style={styles.chips}>
                {EQUIPMENT_KINDS.map(item => (
                  <Chip key={item.id} label={item.label} selected={kind === item.id} onPress={() => setKind(item.id)} />
                ))}
              </View>
              <Field
                label="Número de serie"
                value={serial}
                onChangeText={setSerial}
                error={shown('serial')}
                autoCapitalize="characters"
                autoCorrect={false}
              />
              <Field label="Marca y modelo (opcional)" value={model} onChangeText={setModel} />
            </View>
          </>
        ) : (
          <View style={styles.group}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              Rol
            </Txt>
            <View style={styles.chips}>
              <Chip label={ROLE_LABELS.agent} selected={role === 'agent'} onPress={() => setRole('agent')} />
              {owner ? (
                <Chip label={ROLE_LABELS.admin} selected={role === 'admin'} onPress={() => setRole('admin')} />
              ) : null}
            </View>
            <Txt variant="meta" color="textMuted">
              {role === 'admin'
                ? 'Puede invitar personas y cambiar la configuración del espacio.'
                : 'Atiende tickets; no cambia accesos ni configuración.'}
            </Txt>
          </View>
        )}
        {error ? <Notice text={error} /> : null}
      </Screen>
      {sensitive.sheet}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  actions: { alignSelf: 'stretch', gap: space[2], marginTop: space[3] },
  bottom: { gap: space[2], paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
  center: { textAlign: 'center' },
});
