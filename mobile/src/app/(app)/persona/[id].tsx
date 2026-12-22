import { contactPhoneHref } from '@shared/contact-phone';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { KeyRound, MailPlus, Phone, UserX } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import {
  WorkspaceGate,
  clientStatus,
  inventorySchema,
  linkSchema,
  ticketNumber,
  ticketPageSchema,
  useLoad,
  useWorkspace,
  type Member,
  type WorkspaceData,
} from '@/data';
import { EquipmentTile } from '@/features/equipment-icon';
import {
  ACCESS_LABELS,
  COMPANY_MANAGER_LABEL,
  ROLE_LABELS,
  accessState,
  canManage,
  memberRoleLabel,
} from '@/features/people/model';
import { Cancelled, useSensitive } from '@/features/reauth';
import { ago } from '@/format/time';
import { brand, radius, space, useTheme } from '@/theme';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  Field,
  Header,
  Hero,
  Notice,
  Screen,
  SectionLabel,
  Sheet,
  TicketStub,
  Txt,
} from '@/ui';

const invitationSchema = z.object({ invitationUrl: z.string() });

export default function Person() {
  return <WorkspaceGate>{data => <PersonScreen data={data} />}</WorkspaceGate>;
}

/** One person as the team sees them: contact, access, equipment and tickets; administrators manage their access. */
function PersonScreen({ data }: { data: WorkspaceData }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const sensitive = useSensitive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picking, setPicking] = useState<'company' | 'role' | 'erase' | null>(null);
  const member = data.members.find(item => item.id === id);
  const manage = canManage(data.viewer.role);

  const loadEquipment = useCallback(
    async () => (await request('/api/equipment?filter=assigned', { schema: inventorySchema })).data?.equipment ?? [],
    [request],
  );
  const equipment = useLoad(loadEquipment);

  if (!member)
    return (
      <Screen top={<Header title="Persona" />}>
        <Notice text="Esta persona ya no está en el espacio." />
      </Screen>
    );

  const state = accessState(member);
  const access = ACCESS_LABELS[state];
  const company = data.companies.find(item => item.id === member.customerCompanyId)?.name;
  const theirs = (equipment.data ?? []).filter(item => item.assignedMemberId === member.id);
  const self = member.id === data.viewer.id;
  // Only the owner changes an administrator or the owner, as on the web.
  const canChange =
    manage && !self && member.role !== 'owner' && (member.role !== 'admin' || data.viewer.role === 'owner');

  async function act(task: () => Promise<void>, done?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sensitive.run(task);
      await refresh();
      if (done) setNotice(done);
    } catch (cause) {
      if (!(cause instanceof Cancelled))
        setError(cause instanceof Error ? cause.message : 'No pudimos hacer el cambio.');
    } finally {
      setBusy(false);
    }
  }

  const share = (message: string) => void Share.share({ message }).catch(() => undefined);

  const resend = () =>
    act(async () => {
      const result = await request(`/api/members/${member.id}/invite`, {
        method: 'POST',
        body: {},
        schema: invitationSchema,
      });
      const url = result.data?.invitationUrl;
      if (url)
        Alert.alert(
          'Invitación renovada',
          `Le enviamos un correo nuevo a ${member.email}. El enlace anterior ya no sirve.`,
          [
            { text: 'Compartir enlace', onPress: () => share(`Tu invitación a Daybook Ticket: ${url}`) },
            { text: 'Listo', style: 'cancel' },
          ],
        );
    });

  const resetLink = () =>
    act(async () => {
      const result = await request(`/api/members/${member.id}/password-reset`, {
        method: 'POST',
        body: {},
        schema: linkSchema,
      });
      const url = result.data?.url;
      if (url)
        Alert.alert(
          'Enlace para nueva contraseña',
          'Compártelo solo con esta persona: sirve una vez y vence pronto. Nunca le pidas su contraseña.',
          [
            { text: 'Compartir enlace', onPress: () => share(`Crea tu nueva contraseña de Daybook Ticket: ${url}`) },
            { text: 'Cancelar', style: 'cancel' },
          ],
        );
    });

  const patch = (body: Record<string, unknown>, done: string) =>
    act(async () => {
      await request(`/api/members/${member.id}`, { method: 'PATCH', body });
    }, done);

  const revoke = () =>
    Alert.alert(
      'Quitar acceso',
      `${member.name} no podrá entrar ni ver sus tickets. Sus tickets y su historial se conservan.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Quitar acceso',
          style: 'destructive',
          onPress: () => void patch({ status: 'revoked' }, 'Acceso quitado.'),
        },
      ],
    );

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title={member.role === 'client' ? ROLE_LABELS.client : 'Equipo'} />}
    >
      <Hero>
        <View style={styles.who}>
          <Avatar name={member.name} size={56} onDark />
          <View style={styles.fill}>
            <Txt variant="heading" weight="bold" accessibilityRole="header" style={{ color: brand.cream }}>
              {member.name}
            </Txt>
            <Txt variant="meta" selectable style={{ color: brand.creamMuted }}>
              {member.email}
            </Txt>
            <Txt variant="meta" style={{ color: brand.creamMuted }}>
              {member.role === 'client' ? (company ?? 'Sin empresa') : memberRoleLabel(member)}
            </Txt>
            {member.role === 'client' && member.companyAccess === 'manager' ? (
              <Txt variant="meta" style={{ color: brand.creamMuted }}>
                {COMPANY_MANAGER_LABEL}
              </Txt>
            ) : null}
          </View>
        </View>
      </Hero>
      <View style={styles.row}>
        <Badge label={access.label} tone={access.tone} />
        {member.isTest ? <Badge label="Prueba" tone="info" /> : null}
      </View>
      {notice ? <Notice tone="info" text={notice} /> : null}
      {error ? <Notice text={error} /> : null}

      {member.phone ? (
        <Card>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Llamar a ${member.name}, ${member.phone}`}
            onPress={() => void Linking.openURL(contactPhoneHref(member.phone ?? ''))}
            style={styles.line}
          >
            <Phone size={20} color={colors.brand} />
            <Txt style={styles.fill}>{member.phone}</Txt>
            <Txt variant="meta" color="textMuted">
              {member.phoneConfirmedAt ? 'Llamar' : 'Sin confirmar · Llamar'}
            </Txt>
          </Pressable>
        </Card>
      ) : null}

      {member.role === 'client' ? (
        <View style={styles.group}>
          <SectionLabel label="Equipos" count={theirs.length} />
          {theirs.map(item => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.assetTag ?? 'Sin etiqueta'}, ${item.category}`}
              onPress={() => router.push(`/equipo/${item.id}`)}
              style={({ pressed }) => [
                styles.equipment,
                {
                  backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <EquipmentTile category={item.category} size={40} />
              <View style={styles.fill}>
                <Txt weight="mono">{item.assetTag ?? 'Sin etiqueta'}</Txt>
                <Txt variant="meta" color="textMuted">
                  {[item.category, item.model].filter(Boolean).join(' · ')}
                </Txt>
              </View>
            </Pressable>
          ))}
          {!theirs.length && !equipment.loading ? (
            <Txt variant="meta" color="textMuted">
              Sin equipos asignados. Se asignan desde Inventario.
            </Txt>
          ) : null}
        </View>
      ) : null}

      {member.role === 'client' ? <RecentTickets email={member.email} /> : null}

      {canChange ? (
        <View style={styles.group}>
          <SectionLabel label="Acceso" />
          {state === 'invited' || state === 'expired' ? (
            <Button
              label="Reenviar invitación"
              variant="secondary"
              disabled={busy}
              icon={<MailPlus size={20} color={colors.text} />}
              onPress={() => void resend()}
            />
          ) : null}
          {state === 'active' && member.hasAccount ? (
            <Button
              label="Enlace para nueva contraseña"
              variant="secondary"
              disabled={busy}
              icon={<KeyRound size={20} color={colors.text} />}
              onPress={() => void resetLink()}
            />
          ) : null}
          {member.role === 'client' && state !== 'revoked' ? (
            <Button label="Cambiar empresa" variant="secondary" disabled={busy} onPress={() => setPicking('company')} />
          ) : null}
          {member.role !== 'client' && state !== 'revoked' ? (
            <Button label="Cambiar rol" variant="secondary" disabled={busy} onPress={() => setPicking('role')} />
          ) : null}
          {state === 'revoked' && member.name !== ERASED_NAME ? (
            <Button
              label="Eliminar y anonimizar"
              variant="danger"
              disabled={busy}
              icon={<UserX size={20} color={colors.dangerActionText} />}
              onPress={() => setPicking('erase')}
            />
          ) : null}
          {state === 'revoked' ? (
            <Button
              label="Devolver acceso"
              variant="secondary"
              disabled={busy}
              onPress={() => void patch({ status: member.hasAccount ? 'active' : 'invited' }, 'Acceso devuelto.')}
            />
          ) : (
            <Button
              label="Quitar acceso"
              variant="danger"
              disabled={busy}
              icon={<UserX size={20} color={colors.dangerActionText} />}
              onPress={revoke}
            />
          )}
        </View>
      ) : null}

      {picking === 'company' ? (
        <Sheet visible title="Empresa" onClose={() => setPicking(null)}>
          <Txt variant="meta" color="textMuted">
            Sus tickets nuevos quedan en la empresa que elijas.
          </Txt>
          <View style={styles.chips}>
            {data.companies.map(item => (
              <Chip
                key={item.id}
                label={item.name}
                selected={member.customerCompanyId === item.id}
                onPress={() => {
                  setPicking(null);
                  if (member.customerCompanyId !== item.id)
                    void patch({ customerCompanyId: item.id }, 'Empresa cambiada.');
                }}
              />
            ))}
          </View>
        </Sheet>
      ) : picking === 'erase' ? (
        <EraseSheet
          name={member.name}
          busy={busy}
          onClose={() => setPicking(null)}
          onConfirm={() => {
            setPicking(null);
            void act(async () => {
              await request(`/api/members/${member.id}/erase`, { method: 'POST', body: { confirmation: 'ELIMINAR' } });
            }, 'Cuenta eliminada y datos anonimizados.');
          }}
        />
      ) : picking === 'role' ? (
        <RoleSheet
          member={member}
          owner={data.viewer.role === 'owner'}
          onClose={() => setPicking(null)}
          onPick={role => {
            setPicking(null);
            if (role !== member.role) void patch({ role }, 'Rol cambiado.');
          }}
        />
      ) : null}
      {sensitive.sheet}
    </Screen>
  );
}

/** The client's latest tickets, found by their email like the web's search. */
function RecentTickets({ email }: { email: string }) {
  const router = useRouter();
  const { request } = useWorkspace();
  const load = useCallback(
    async () =>
      (
        await request(`/api/tickets/search?queue=all&limit=10&q=${encodeURIComponent(email)}`, {
          schema: ticketPageSchema,
        })
      ).data?.items ?? [],
    [request, email],
  );
  const tickets = useLoad(load);
  return (
    <View style={styles.group}>
      <SectionLabel label="Tickets recientes" count={tickets.data?.length} />
      {(tickets.data ?? []).map(ticket => {
        const status = clientStatus(ticket);
        return (
          <TicketStub
            key={ticket.id}
            number={ticketNumber(ticket.id)}
            title={ticket.subject}
            badge={<Badge label={status.label} tone={status.tone} />}
            tone={status.tone}
            trailing={`Actualizado ${ago(ticket.updatedAt)}`}
            accessibilityLabel={`Ticket ${ticketNumber(ticket.id).slice(1)}: ${ticket.subject}. ${status.label}.`}
            onPress={() => router.push(`/atender/${ticket.id}`)}
          />
        );
      })}
      {tickets.data && !tickets.data.length ? (
        <Txt variant="meta" color="textMuted">
          Aún no tiene tickets.
        </Txt>
      ) : null}
    </View>
  );
}

/** What `lib/member-erasure.ts` leaves instead of the name: such a person cannot be erased again. */
const ERASED_NAME = 'Persona eliminada';

/** «Eliminar y anonimizar»: it cannot be undone, so the administrator types ELIMINAR, as on the web. */
function EraseSheet({
  name,
  busy,
  onClose,
  onConfirm,
}: {
  name: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState('');
  return (
    <Sheet
      visible
      title="Eliminar y anonimizar"
      onClose={onClose}
      footer={
        <Button
          label="Eliminar definitivamente"
          variant="danger"
          busy={busy}
          disabled={typed.trim().toUpperCase() !== 'ELIMINAR'}
          onPress={onConfirm}
        />
      }
    >
      <Txt>
        Se elimina la cuenta de {name}: su nombre, correo y celular se reemplazan por «{ERASED_NAME}» en todo el
        espacio, y si no tiene otro espacio se borran su contraseña, su verificación en dos pasos y sus sesiones.
      </Txt>
      <Txt variant="meta" color="textMuted">
        Sus tickets y lo que escribió quedan como registro de la empresa, sin su nombre. No se puede deshacer.
      </Txt>
      <Field
        label="Escribe ELIMINAR para confirmar"
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
      />
    </Sheet>
  );
}

function RoleSheet({
  member,
  owner,
  onClose,
  onPick,
}: {
  member: Member;
  owner: boolean;
  onClose: () => void;
  onPick: (role: 'agent' | 'admin') => void;
}) {
  return (
    <Sheet visible title="Rol" onClose={onClose}>
      <View style={styles.chips}>
        <Chip label={ROLE_LABELS.agent} selected={member.role === 'agent'} onPress={() => onPick('agent')} />
        {owner ? (
          <Chip label={ROLE_LABELS.admin} selected={member.role === 'admin'} onPress={() => onPick('admin')} />
        ) : null}
      </View>
      <Txt variant="meta" color="textMuted">
        Un admin de empresa invita personas y cambia la configuración; un agente atiende tickets.
      </Txt>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  who: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  group: { gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  line: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[4] },
  equipment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
});
