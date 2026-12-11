import { useRouter } from 'expo-router';
import { ChevronRight, KeyRound, MailOpen } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';

import { useSession } from '@/session';
import { brand, radius, space, touchTarget, useTheme } from '@/theme';
import { BrandLockup, Button, Field, Hero, Notice, Screen, Txt } from '@/ui';

/** Sign-in, its second step, and what the person sees while the phone restores or cannot reach the session. */
export default function SignIn() {
  const { state } = useSession();
  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.brand}>
          <Hero>
            <BrandLockup markSize={48} onDark />
            <Txt style={{ color: brand.creamMuted }}>Tu portal de soporte TI: pide ayuda y sigue tus tickets.</Txt>
          </Hero>
        </View>
        {state.status === 'loading' ? (
          <Restoring />
        ) : state.status === 'offline' ? (
          <Offline />
        ) : state.status === 'second-factor' ? (
          <SecondFactor />
        ) : state.status === 'no-workspace' ? (
          <NoWorkspace email={state.identity.email} />
        ) : (
          <Credentials />
        )}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Restoring() {
  const { colors } = useTheme();
  return (
    <View style={styles.centered} accessibilityRole="progressbar" accessibilityLabel="Abriendo tu sesión">
      <ActivityIndicator color={colors.text} />
    </View>
  );
}

function Offline() {
  const { retry } = useSession();
  return (
    <View style={styles.block}>
      <Txt variant="title" weight="bold" accessibilityRole="header">
        Sin conexión con Daybook
      </Txt>
      <Txt color="textMuted">Revisa tu señal o el wifi. Tu sesión sigue guardada en este teléfono.</Txt>
      <Button label="Reintentar" onPress={() => void retry()} />
    </View>
  );
}

function NoWorkspace({ email }: { email: string }) {
  const { signOut } = useSession();
  return (
    <View style={styles.block}>
      <Txt variant="title" weight="bold" accessibilityRole="header">
        Tu cuenta no tiene acceso activo
      </Txt>
      <Txt color="textMuted">
        Entraste como {email}, pero esa cuenta no pertenece a ningún espacio activo. Pide a tu administrador que revise
        tu acceso.
      </Txt>
      <Button label="Cerrar sesión" variant="secondary" onPress={() => void signOut()} />
    </View>
  );
}

function Credentials() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const emailError = touched && !/^\S+@\S+\.\S+$/.test(email.trim()) ? 'Escribe tu correo completo.' : null;
  const passwordError = touched && !password ? 'Escribe tu contraseña.' : null;

  async function submit() {
    setTouched(true);
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim()) || !password) return;
    setBusy(true);
    try {
      await signIn(email, password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <View style={styles.heading}>
        <Txt variant="display" weight="bold" accessibilityRole="header">
          Entra a tu cuenta
        </Txt>
        <Txt color="textMuted">Con tu correo de trabajo y tu contraseña.</Txt>
      </View>
      {error ? <Notice text={error} /> : null}
      <View style={styles.form}>
        <Field
          label="Correo"
          testID="campo-correo"
          value={email}
          onChangeText={setEmail}
          error={emailError}
          placeholder="nombre@empresa.cl"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
          editable={!busy}
        />
        <Field
          label="Contraseña"
          testID="campo-contrasena"
          value={password}
          onChangeText={setPassword}
          error={passwordError}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          editable={!busy}
        />
        <Button label={busy ? 'Entrando' : 'Entrar'} busy={busy} onPress={() => void submit()} />
      </View>
      <Help />
    </>
  );
}

/** The two questions people have at the door, each with its answer in one line. */
function Help() {
  const { colors } = useTheme();
  const router = useRouter();
  return (
    <View style={[styles.help, { backgroundColor: colors.surfaceMuted }]}>
      <HelpRow
        icon={<MailOpen size={20} color={colors.brand} />}
        title="¿Primera vez? Activa tu cuenta"
        text="Con el enlace de tu invitación creas tu contraseña aquí mismo."
        onPress={() => router.push('/activar')}
      />
      <View style={[styles.helpRule, { backgroundColor: colors.border }]} />
      <HelpRow
        icon={<KeyRound size={20} color={colors.brand} />}
        title="¿Olvidaste tu contraseña?"
        text="Pídele a tu administrador un enlace y créala aquí."
        onPress={() => router.push('/nueva-contrasena')}
      />
    </View>
  );
}

function HelpRow({
  icon,
  title,
  text,
  onPress,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      style={styles.helpRow}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${text}`}
      onPress={onPress}
    >
      {icon}
      <View style={styles.helpText}>
        <Txt variant="meta" weight="semibold">
          {title}
        </Txt>
        <Txt variant="meta" color="textMuted">
          {text}
        </Txt>
      </View>
      <ChevronRight size={20} color={colors.textMuted} />
    </Pressable>
  );
}

function SecondFactor() {
  const { verifySecondFactor, cancelSecondFactor } = useSession();
  const { colors } = useTheme();
  const [kind, setKind] = useState<'totp' | 'recovery'>('totp');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const recovery = kind === 'recovery';

  async function submit() {
    setError(null);
    if (!code.trim()) {
      setError(recovery ? 'Escribe uno de tus códigos de recuperación.' : 'Escribe el código de 6 dígitos.');
      return;
    }
    setBusy(true);
    try {
      await verifySecondFactor(code, kind);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos verificar el código.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <View style={styles.heading}>
        <Txt variant="display" weight="bold" accessibilityRole="header">
          Verificación en dos pasos
        </Txt>
        <Txt color="textMuted">
          {recovery
            ? 'Escribe uno de tus códigos de recuperación. Cada código sirve una sola vez.'
            : 'Abre tu aplicación autenticadora y escribe el código de Daybook Ticket.'}
        </Txt>
      </View>
      {error ? <Notice text={error} /> : null}
      <View style={styles.form}>
        <Field
          label={recovery ? 'Código de recuperación' : 'Código de 6 dígitos'}
          testID="campo-codigo"
          value={code}
          onChangeText={setCode}
          keyboardType={recovery ? 'default' : 'number-pad'}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={recovery ? 'off' : 'one-time-code'}
          textContentType={recovery ? 'none' : 'oneTimeCode'}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          editable={!busy}
          autoFocus
        />
        <Button label={busy ? 'Verificando' : 'Verificar'} busy={busy} onPress={() => void submit()} />
      </View>
      <View style={styles.links}>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          style={styles.link}
          onPress={() => {
            setKind(recovery ? 'totp' : 'recovery');
            setCode('');
            setError(null);
          }}
        >
          <Txt weight="semibold" style={[styles.underline, { textDecorationColor: colors.text }]}>
            {recovery ? 'Usar la aplicación autenticadora' : 'Usar un código de recuperación'}
          </Txt>
        </Pressable>
        <Pressable accessibilityRole="button" hitSlop={8} style={styles.link} onPress={() => void cancelSecondFactor()}>
          <Txt color="textMuted" style={[styles.underline, { textDecorationColor: colors.textMuted }]}>
            Volver al inicio de sesión
          </Txt>
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  brand: { paddingTop: space[4] },
  centered: { paddingTop: space[8], alignItems: 'center' },
  block: { gap: space[4] },
  heading: { gap: space[2] },
  form: { gap: space[4] },
  links: { gap: space[1] },
  link: { minHeight: touchTarget, justifyContent: 'center' },
  underline: { textDecorationLine: 'underline' },
  help: { padding: space[4], gap: space[3], borderRadius: radius.card },
  helpRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space[3] },
  helpText: { flex: 1, gap: 2 },
  helpRule: { height: StyleSheet.hairlineWidth },
});
