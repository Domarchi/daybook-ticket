import { Check, Link2, Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, Share, StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { WorkspaceGate, renewedLinksSchema, useWorkspace, type WorkspaceData } from '@/data';
import { ACCESS_LABELS, accessState, canManage } from '@/features/people/model';
import { Cancelled, useSensitive } from '@/features/reauth';
import { clock, dayLabel } from '@/format/time';
import { radius, space, useTheme } from '@/theme';
import { Badge, Button, Empty, Header, Notice, Screen, SectionLabel, Txt } from '@/ui';

type Renewed = z.infer<typeof renewedLinksSchema>;

/** The message an administrator sends by WhatsApp or SMS: whose link it is, the link and until when it works. */
export function linkMessage(name: string, url: string, expiresAt: string): string {
  const first = name.trim().split(/\s+/)[0] ?? name;
  return `Hola ${first}, este es tu enlace personal para activar tu cuenta de Daybook Ticket: ${url}\nVence ${dayLabel(expiresAt).toLowerCase()} a las ${clock(expiresAt)} y sirve una sola vez.`;
}

export default function LinksScreen() {
  return <WorkspaceGate>{data => <Links data={data} />}</WorkspaceGate>;
}

/**
 * «Enlaces de invitación» of the web: new links for people who have not activated their account, to hand out by
 * WhatsApp or message. No email is sent; each renewal makes the previous link stop working.
 */
function Links({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const sensitive = useSensitive();
  const invited = data.members
    .filter(member => member.status === 'invited')
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const [chosen, setChosen] = useState<string[]>(() =>
    invited.filter(member => accessState(member) === 'expired').map(member => member.id),
  );
  const [renewed, setRenewed] = useState<Renewed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canManage(data.viewer.role))
    return (
      <Screen top={<Header title="Enlaces de invitación" />}>
        <Notice text="Los enlaces de invitación son para administradores." />
      </Screen>
    );

  async function renew() {
    setBusy(true);
    setError(null);
    try {
      const result = await sensitive.run(() =>
        request('/api/members/invitations', {
          method: 'POST',
          body: { memberIds: chosen },
          schema: renewedLinksSchema,
        }),
      );
      await refresh();
      if (result.data) setRenewed(result.data);
    } catch (cause) {
      if (!(cause instanceof Cancelled))
        setError(cause instanceof Error ? cause.message : 'No pudimos renovar los enlaces.');
    } finally {
      setBusy(false);
    }
  }

  const share = (name: string, url: string) =>
    void Share.share({ message: linkMessage(name, url, renewed?.expiresAt ?? new Date().toISOString()) }).catch(
      () => undefined,
    );

  if (renewed)
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']} top={<Header title="Enlaces nuevos" />}>
        <Notice
          tone="info"
          text={`Comparte cada enlace solo con su persona. Vencen ${dayLabel(renewed.expiresAt).toLowerCase()} a las ${clock(renewed.expiresAt)}; los anteriores ya no sirven. No se envió ningún correo.`}
        />
        {renewed.invitations.map(item => (
          <View
            key={item.email}
            style={[styles.person, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle }]}
          >
            <View style={styles.fill}>
              <Txt weight="semibold">{item.name}</Txt>
              <Txt variant="meta" color="textMuted">
                {[item.email, item.company].filter(Boolean).join(' · ')}
              </Txt>
            </View>
            <Button
              label="Compartir"
              variant="secondary"
              icon={<Share2 size={18} color={colors.text} />}
              onPress={() => share(item.name, item.url)}
            />
          </View>
        ))}
        <Button label="Listo" onPress={() => setRenewed(null)} />
      </Screen>
    );

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Enlaces de invitación" />}
      bottom={
        invited.length ? (
          <View style={styles.bottom}>
            <Button
              label={busy ? 'Renovando' : chosen.length === 1 ? 'Renovar 1 enlace' : `Renovar ${chosen.length} enlaces`}
              busy={busy}
              disabled={!chosen.length}
              onPress={() =>
                Alert.alert(
                  'Renovar enlaces',
                  'Los enlaces anteriores de estas personas dejarán de servir. No se envía ningún correo: tú compartes los nuevos.',
                  [
                    { text: 'Cancelar', style: 'cancel' },
                    { text: 'Renovar', onPress: () => void renew() },
                  ],
                )
              }
            />
          </View>
        ) : undefined
      }
    >
      <Txt variant="meta" color="textMuted">
        Personas invitadas que aún no activan su cuenta. Elige a quién darle un enlace nuevo; las invitaciones vencidas
        vienen marcadas.
      </Txt>
      {error ? <Notice text={error} /> : null}
      {invited.length ? (
        <>
          <SectionLabel label="Sin activar" count={invited.length} />
          {invited.map(member => {
            const selected = chosen.includes(member.id);
            const access = ACCESS_LABELS[accessState(member)];
            return (
              <Pressable
                key={member.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${member.name}. ${access.label}.`}
                onPress={() => setChosen(selected ? chosen.filter(id => id !== member.id) : [...chosen, member.id])}
                style={[
                  styles.person,
                  {
                    backgroundColor: colors.surfaceRaised,
                    borderColor: selected ? colors.action : colors.borderSubtle,
                  },
                ]}
              >
                <View
                  style={[
                    styles.box,
                    {
                      borderColor: selected ? colors.action : colors.borderStrong,
                      backgroundColor: selected ? colors.action : 'transparent',
                    },
                  ]}
                >
                  {selected ? <Check size={16} color={colors.actionText} /> : null}
                </View>
                <View style={styles.fill}>
                  <Txt weight="semibold">{member.name}</Txt>
                  <Txt variant="meta" color="textMuted">
                    {member.email}
                  </Txt>
                  <Badge label={access.label} tone={access.tone} />
                </View>
              </Pressable>
            );
          })}
        </>
      ) : (
        <Empty icon={<Link2 size={26} color={colors.brand} />} title="Todas las personas ya activaron su cuenta" />
      )}
      {sensitive.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: 4 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  bottom: { paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
});
