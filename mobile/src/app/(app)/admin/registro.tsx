import { ClipboardList } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, View } from 'react-native';

import {
  ACCESS_REQUEST_LABELS,
  DECIDABLE_STATUSES,
  WorkspaceGate,
  accessRequestsSchema,
  decisionResultSchema,
  useLoad,
  useWorkspace,
  type AccessRequest,
  type WorkspaceData,
} from '@/data';
import { canManage } from '@/features/people/model';
import { Cancelled, useSensitive } from '@/features/reauth';
import { dayLabel } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Badge, Button, Card, Chip, Empty, Field, Header, Notice, Screen, Txt, type BadgeTone } from '@/ui';

const TONES: Record<string, BadgeTone> = {
  pending: 'warning',
  approved: 'success',
  invited: 'success',
  not_ticket: 'neutral',
  already_member: 'info',
};

export default function RegistrationScreen() {
  return <WorkspaceGate>{data => <Registrations data={data} />}</WorkspaceGate>;
}

/**
 * «Registro por formulario» of the web: the people who asked for access with the company form. Giving access needs
 * a company and an email; switching the intake on or off stays on the web.
 */
function Registrations({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const sensitive = useSensitive();
  const load = useCallback(
    async () => (await request('/api/members/access-requests', { schema: accessRequestsSchema })).data,
    [request],
  );
  const list = useLoad(load);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!canManage(data.viewer.role))
    return (
      <Screen top={<Header title="Registro por formulario" />}>
        <Notice text="El registro por formulario es para administradores." />
      </Screen>
    );

  const requests = (list.data?.requests ?? []).filter(item => all || item.status === 'pending');
  const pending = (list.data?.requests ?? []).filter(item => item.status === 'pending').length;

  async function decide(
    item: AccessRequest,
    decision: 'ticket' | 'not_ticket',
    companyId: string | null,
    email: string,
  ) {
    setError(null);
    setNotice(null);
    try {
      const result = await sensitive.run(() =>
        request('/api/members/access-requests/decisions', {
          method: 'POST',
          body: {
            decision,
            items: [{ id: item.id, companyId: companyId ?? null, email: item.email ? null : email.trim() || null }],
          },
          schema: decisionResultSchema,
        }),
      );
      await Promise.all([list.reload(), refresh()]);
      const outcome = result.data;
      if (outcome?.invitation) {
        const message = outcome.invitation.message;
        Alert.alert('Cuenta creada', `Comparte con ${outcome.invitation.name} su enlace para activarla.`, [
          { text: 'Compartir', onPress: () => void Share.share({ message }).catch(() => undefined) },
          { text: 'Después', style: 'cancel' },
        ]);
      } else if (outcome?.alreadyMember) setNotice(`${item.name} ya tenía una cuenta en este espacio.`);
      else if (outcome?.approved)
        setNotice(`${item.name}: aprobada. El formulario le enviará el correo con su enlace.`);
      else if (outcome?.notTicket) setNotice(`${item.name}: marcada como «No usa Ticket».`);
    } catch (cause) {
      if (!(cause instanceof Cancelled))
        setError(cause instanceof Error ? cause.message : 'No pudimos guardar la decisión.');
    }
  }

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Registro por formulario" />}
      onRefresh={list.reload}
    >
      {list.data ? (
        <Txt variant="meta" color="textMuted">
          Recepción: {list.data.intake.mode === 'on' ? 'recibiendo respuestas' : 'apagada'}. Se enciende o se apaga en
          la web.
        </Txt>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
      >
        <Chip label={`Por decidir ${pending}`} selected={!all} onPress={() => setAll(false)} />
        <Chip label={`Todas ${list.data?.requests.length ?? 0}`} selected={all} onPress={() => setAll(true)} />
      </ScrollView>
      {notice ? <Notice tone="info" text={notice} /> : null}
      {error ? <Notice text={error} /> : null}
      {list.error && !list.data ? <Notice text={list.error} /> : null}
      {requests.map(item => (
        <RequestCard
          key={item.id}
          item={item}
          data={data}
          onDecide={(decision, companyId, email) => void decide(item, decision, companyId, email)}
        />
      ))}
      {list.data && !requests.length ? (
        <Empty
          icon={<ClipboardList size={26} color={colors.brand} />}
          title={all ? 'Aún no hay respuestas' : 'Nada por decidir'}
        />
      ) : null}
      {sensitive.sheet}
    </Screen>
  );
}

function RequestCard({
  item,
  data,
  onDecide,
}: {
  item: AccessRequest;
  data: WorkspaceData;
  onDecide: (decision: 'ticket' | 'not_ticket', companyId: string | null, email: string) => void;
}) {
  const guess =
    item.companyId ??
    data.companies.find(company => company.name.toLowerCase() === (item.companyName ?? '').toLowerCase())?.id ??
    null;
  const [companyId, setCompanyId] = useState<string | null>(guess);
  const [email, setEmail] = useState('');
  const decidable = (DECIDABLE_STATUSES as readonly string[]).includes(item.status);
  const needsEmail = !item.email;
  const ready = Boolean(companyId) && (!needsEmail || /^\S+@\S+\.\S+$/.test(email.trim()));
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Txt weight="semibold" style={styles.fill}>
          {item.name}
        </Txt>
        <Badge label={ACCESS_REQUEST_LABELS[item.status] ?? item.status} tone={TONES[item.status] ?? 'neutral'} />
      </View>
      <Txt variant="meta" color="textMuted">
        {[item.email ?? 'Sin correo', item.phone, item.jobTitle, item.companyName].filter(Boolean).join(' · ')}
      </Txt>
      <Txt variant="caption" color="textMuted">
        {item.submittedAt
          ? `Respondió ${dayLabel(item.submittedAt).toLowerCase()}`
          : `Recibida ${dayLabel(item.createdAt).toLowerCase()}`}
        {item.decidedByName ? ` · decidió ${item.decidedByName}` : ''}
      </Txt>
      {decidable ? (
        <>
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
          {needsEmail ? (
            <Field
              label="Correo (no lo escribió en el formulario)"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
          ) : null}
          <View style={styles.actions}>
            <View style={styles.fill}>
              <Button
                label="No usa Ticket"
                variant="secondary"
                onPress={() => onDecide('not_ticket', companyId, email)}
              />
            </View>
            <View style={styles.fill}>
              <Button label="Dar acceso" disabled={!ready} onPress={() => onDecide('ticket', companyId, email)} />
            </View>
          </View>
          {needsEmail ? (
            <Txt variant="caption" color="textMuted">
              Sin correo del formulario, Daybook crea la cuenta y te da el enlace para compartirlo tú.
            </Txt>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  row: { gap: 8, paddingHorizontal: 20 },
  card: { gap: space[2], padding: space[4] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  actions: { flexDirection: 'row', gap: space[2], marginTop: space[1] },
});
