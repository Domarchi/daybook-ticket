import { KeyRound, Laptop, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';

import {
  WorkspaceGate,
  backupCodesSchema,
  enrollmentSchema,
  securityStatusSchema,
  sessionsSchema,
  useLoad,
  useWorkspace,
  type DeviceSession,
} from '@/data';
import { Cancelled, useSensitive } from '@/features/reauth';
import { groupKey, isPhoneSession, totpSecret } from '@/features/security/model';
import { dayLabel } from '@/format/time';
import { radius, space, useTheme } from '@/theme';
import { Badge, Button, Card, Field, Header, Notice, Screen, SectionLabel, Sheet, Txt } from '@/ui';

export default function Security() {
  return <WorkspaceGate>{() => <SecurityScreen />}</WorkspaceGate>;
}

/**
 * The person's own security, as on the web's «Seguridad»: two-step verification with an authenticator app, the
 * recovery codes and the open sessions. The same for clients and the team.
 */
function SecurityScreen() {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const sensitive = useSensitive();
  const loadStatus = useCallback(
    async () => (await request('/api/security', { schema: securityStatusSchema })).data,
    [request],
  );
  const loadSessions = useCallback(
    async () => (await request('/api/security/sessions', { schema: sessionsSchema })).data?.sessions ?? [],
    [request],
  );
  const status = useLoad(loadStatus);
  const sessions = useLoad(loadSessions);
  const [enrolling, setEnrolling] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [asking, setAsking] = useState<'codes' | 'disable' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function act(task: () => Promise<void>, done?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sensitive.run(task);
      await Promise.all([status.reload(), sessions.reload()]);
      if (done) setNotice(done);
    } catch (cause) {
      if (!(cause instanceof Cancelled))
        setError(cause instanceof Error ? cause.message : 'No pudimos hacer el cambio.');
    } finally {
      setBusy(false);
    }
  }

  const state = status.data;
  const others = (sessions.data ?? []).filter(session => !session.current);
  const mandatory = Boolean(state?.policy?.requireStaffMfa) && state?.role !== 'client';

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Seguridad" />}
      onRefresh={async () => void (await Promise.all([status.reload(), sessions.reload()]))}
    >
      {status.error && !state ? <Notice text={status.error} /> : null}
      {notice ? <Notice tone="info" text={notice} /> : null}
      {error ? <Notice text={error} /> : null}

      {state ? (
        <View style={styles.group}>
          <SectionLabel label="Verificación en dos pasos" />
          <Card style={styles.card}>
            <View style={styles.head}>
              {state.enabled ? (
                <ShieldCheck size={24} color={colors.success} />
              ) : (
                <ShieldOff size={24} color={colors.textMuted} />
              )}
              <View style={styles.fill}>
                <Txt weight="semibold">{state.enabled ? 'Activada' : 'Desactivada'}</Txt>
                <Txt variant="meta" color="textMuted">
                  {state.enabled
                    ? 'Al entrar te pedimos tu contraseña y un código de tu aplicación autenticadora.'
                    : 'Suma un código de tu teléfono a la contraseña: aunque alguien la sepa, no podrá entrar.'}
                </Txt>
              </View>
            </View>
            {state.enabled && state.recoveryAcknowledged === false ? (
              <Notice tone="info" text="Genera códigos de recuperación nuevos y guárdalos en un lugar seguro." />
            ) : null}
            {!state.enabled ? (
              <Button
                label="Activar"
                icon={<KeyRound size={20} color={colors.actionText} />}
                onPress={() => setEnrolling(true)}
              />
            ) : (
              <>
                <Button
                  label="Generar códigos de recuperación"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => setAsking('codes')}
                />
                {mandatory ? (
                  <Txt variant="meta" color="textMuted">
                    El espacio exige la verificación en dos pasos al equipo: no se puede desactivar.
                  </Txt>
                ) : (
                  <Button label="Desactivar" variant="secondary" disabled={busy} onPress={() => setAsking('disable')} />
                )}
              </>
            )}
          </Card>
        </View>
      ) : null}

      <View style={styles.group}>
        <SectionLabel label="Sesiones abiertas" count={sessions.data?.length} />
        {(sessions.data ?? []).map(session => (
          <SessionRow
            key={session.id}
            session={session}
            busy={busy}
            onClose={() =>
              void act(async () => {
                await request('/api/security/sessions', { method: 'DELETE', body: { id: session.id } });
              }, 'Sesión cerrada.')
            }
          />
        ))}
        {others.length ? (
          <Button
            label="Cerrar las otras sesiones"
            variant="secondary"
            disabled={busy}
            onPress={() =>
              Alert.alert(
                'Cerrar las otras sesiones',
                'Se cerrará tu cuenta en los demás navegadores y teléfonos. Este queda abierto.',
                [
                  { text: 'Cancelar', style: 'cancel' },
                  {
                    text: 'Cerrar',
                    style: 'destructive',
                    onPress: () =>
                      void act(async () => {
                        await request('/api/security/sessions', { method: 'DELETE', body: { others: true } });
                      }, 'Las otras sesiones quedaron cerradas.'),
                  },
                ],
              )
            }
          />
        ) : null}
      </View>

      {enrolling ? (
        <Enrollment
          onClose={() => setEnrolling(false)}
          onCodes={value => {
            setEnrolling(false);
            setCodes(value);
            void status.reload();
          }}
        />
      ) : null}
      {asking ? (
        <PasswordSheet
          title={asking === 'codes' ? 'Códigos nuevos' : 'Desactivar'}
          text={
            asking === 'codes'
              ? 'Los códigos anteriores dejarán de servir.'
              : 'Tu cuenta quedará protegida solo con la contraseña.'
          }
          action={asking === 'codes' ? 'Generar códigos' : 'Desactivar'}
          onClose={() => setAsking(null)}
          onConfirm={async password => {
            if (asking === 'codes') {
              const result = await request('/api/auth/two-factor/generate-backup-codes', {
                method: 'POST',
                body: { password },
                schema: backupCodesSchema,
              });
              setCodes(result.data?.backupCodes ?? []);
            } else {
              await request('/api/auth/two-factor/disable', { method: 'POST', body: { password } });
              setNotice('Verificación en dos pasos desactivada.');
            }
            setAsking(null);
            await status.reload();
          }}
        />
      ) : null}
      {codes ? (
        <RecoveryCodes
          codes={codes}
          onDone={() =>
            void act(async () => {
              await request('/api/security', {
                method: 'POST',
                body: { action: 'acknowledge_recovery', confirmed: true },
              });
              setCodes(null);
            }, 'Códigos guardados. Ya puedes usarlos si pierdes tu teléfono.')
          }
        />
      ) : null}
      {sensitive.sheet}
    </Screen>
  );
}

function SessionRow({ session, busy, onClose }: { session: DeviceSession; busy: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.session, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle }]}>
      {isPhoneSession(session.label) ? (
        <Smartphone size={22} color={colors.brand} />
      ) : (
        <Laptop size={22} color={colors.brand} />
      )}
      <View style={styles.fill}>
        <Txt weight="semibold">{session.label}</Txt>
        <Txt variant="meta" color="textMuted">
          Inicio: {dayLabel(session.createdAt)}
        </Txt>
      </View>
      {session.current ? (
        <Badge label="Este teléfono" tone="success" />
      ) : (
        <Button label="Cerrar" variant="secondary" disabled={busy} onPress={onClose} />
      )}
    </View>
  );
}

/** Activating: the password, the authenticator (opened on this phone or set up by hand) and its first code. */
function Enrollment({ onClose, onCodes }: { onClose: () => void; onCodes: (codes: string[]) => void }) {
  const { request } = useWorkspace();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function next() {
    setBusy(true);
    setError(null);
    try {
      if (!setup) {
        const result = await request('/api/auth/two-factor/enable', {
          method: 'POST',
          body: { password, method: 'totp' },
          schema: enrollmentSchema,
        });
        setPassword('');
        if (result.data) setSetup({ uri: result.data.totpURI, codes: result.data.backupCodes });
      } else {
        await request('/api/auth/two-factor/verify-totp', { method: 'POST', body: { code: code.trim() } });
        onCodes(setup.codes);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos activar la verificación.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible
      title="Activar verificación en dos pasos"
      onClose={onClose}
      footer={
        <Button
          label={busy ? 'Un momento' : setup ? 'Verificar y activar' : 'Continuar'}
          busy={busy}
          disabled={setup ? code.trim().length < 6 : !password}
          onPress={() => void next()}
        />
      }
    >
      {!setup ? (
        <>
          <Txt color="textMuted">
            Necesitas una aplicación autenticadora en este teléfono (por ejemplo Google Authenticator o Microsoft
            Authenticator). Para empezar, escribe tu contraseña.
          </Txt>
          <Field
            label="Tu contraseña"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            autoFocus
          />
        </>
      ) : (
        <>
          <Txt weight="semibold">1. Agrega Daybook Ticket a tu aplicación autenticadora</Txt>
          <Button
            label="Abrir en mi aplicación autenticadora"
            variant="secondary"
            onPress={() =>
              void Linking.openURL(setup.uri).catch(() =>
                setError('No encontramos una aplicación autenticadora. Instala una o usa la clave a mano.'),
              )
            }
          />
          <Button
            label={showKey ? 'Ocultar clave' : 'Prefiero escribir la clave a mano'}
            variant="secondary"
            onPress={() => setShowKey(!showKey)}
          />
          {showKey ? (
            <Txt weight="mono" selectable style={styles.key}>
              {groupKey(totpSecret(setup.uri))}
            </Txt>
          ) : null}
          <Txt weight="semibold">2. Escribe el código de 6 dígitos que aparece ahí</Txt>
          <Field
            label="Código"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
          />
        </>
      )}
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}

function PasswordSheet({
  title,
  text,
  action,
  onClose,
  onConfirm,
}: {
  title: string;
  text: string;
  action: string;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet
      visible
      title={title}
      onClose={onClose}
      footer={
        <Button
          label={busy ? 'Un momento' : action}
          busy={busy}
          disabled={!password}
          onPress={() => {
            setBusy(true);
            setError(null);
            onConfirm(password)
              .catch(cause => setError(cause instanceof Error ? cause.message : 'No pudimos hacer el cambio.'))
              .finally(() => setBusy(false));
          }}
        />
      }
    >
      <Txt color="textMuted">{text}</Txt>
      <Field
        label="Tu contraseña"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        autoFocus
      />
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}

/** The recovery codes, shown once: each one lets the person in if they lose their phone. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { colors } = useTheme();
  const [saved, setSaved] = useState(false);
  return (
    <Sheet
      visible
      title="Tus códigos de recuperación"
      onClose={() => undefined}
      footer={
        <View style={styles.group}>
          <Button
            label={saved ? 'Ya los guardé' : 'Los guardé en un lugar seguro'}
            variant={saved ? 'primary' : 'secondary'}
            onPress={() => (saved ? onDone() : setSaved(true))}
          />
        </View>
      }
    >
      <Txt color="textMuted">
        Si pierdes este teléfono, cada código te deja entrar una vez. Anótalos y guárdalos fuera del teléfono: no los
        vuelves a ver.
      </Txt>
      <View style={[styles.codes, { backgroundColor: colors.surfaceMuted }]}>
        {codes.map(item => (
          <Txt key={item} weight="mono" selectable style={styles.code}>
            {item}
          </Txt>
        ))}
      </View>
      {saved ? (
        <Txt variant="meta" color="textMuted">
          Toca de nuevo para confirmar y ocultarlos.
        </Txt>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  group: { gap: space[2] },
  card: { gap: space[3], padding: space[4] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  session: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  key: { fontSize: 18, letterSpacing: 1, textAlign: 'center' },
  codes: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], padding: space[3], borderRadius: radius.card },
  code: { width: '46%', textAlign: 'center', fontSize: 16 },
});
