import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';

import { space } from '@/theme';
import { Button, Field, Header, Notice, Screen, Txt } from '@/ui';

/**
 * The shared form of «Activar mi cuenta» and «Crear nueva contraseña»: the personal link (pasted, or already in the
 * address that opened the app), maybe the email, and the new password twice.
 */
export function AccessLinkForm({
  title,
  intro,
  linkLabel,
  initialLink,
  askEmail,
  action,
  readToken,
  onSubmit,
  done,
}: {
  title: string;
  intro: string;
  linkLabel: string;
  initialLink?: string;
  askEmail: boolean;
  action: string;
  readToken: (text: string) => string | null;
  onSubmit: (token: string, email: string, password: string) => Promise<void>;
  /** Shown after success when the person still has to sign in; omitted when the session opens by itself. */
  done?: string;
}) {
  const router = useRouter();
  const [link, setLink] = useState(initialLink ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  const token = readToken(link);
  const problems = {
    link: !token ? 'Pega el enlace completo que te enviaron.' : null,
    email: askEmail && !/^\S+@\S+\.\S+$/.test(email.trim()) ? 'Escribe el correo al que te llegó la invitación.' : null,
    password: password.length < 8 ? 'Usa al menos 8 caracteres.' : null,
    confirm: confirm !== password ? 'Las contraseñas no coinciden.' : null,
  };
  const shown = (key: keyof typeof problems) => (touched ? problems[key] : null);

  async function submit() {
    setTouched(true);
    setError(null);
    if (Object.values(problems).some(Boolean) || !token) return;
    setBusy(true);
    try {
      await onSubmit(token, email, password);
      setPassword('');
      setConfirm('');
      if (done) setFinished(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos completar el paso.');
    } finally {
      setBusy(false);
    }
  }

  if (finished && done)
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']} top={<Header title={title} />}>
        <Notice tone="info" text={done} />
        <Button label="Ir a entrar" onPress={() => (router.canGoBack() ? router.back() : router.replace('/entrar'))} />
      </Screen>
    );

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Screen
        edges={['top', 'left', 'right', 'bottom']}
        top={<Header title={title} />}
        bottom={
          <View style={styles.bottom}>
            <Button label={busy ? 'Un momento' : action} busy={busy} onPress={() => void submit()} />
          </View>
        }
      >
        <Txt color="textMuted">{intro}</Txt>
        <Field
          label={linkLabel}
          testID="campo-enlace"
          value={link}
          onChangeText={setLink}
          error={shown('link')}
          hint={token ? 'Enlace reconocido.' : 'Mantén presionado el campo y elige «Pegar».'}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
        />
        {askEmail ? (
          <Field
            label="Tu correo"
            testID="campo-correo-activar"
            value={email}
            onChangeText={setEmail}
            error={shown('email')}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
          />
        ) : null}
        <Field
          label="Contraseña nueva"
          testID="campo-nueva"
          value={password}
          onChangeText={setPassword}
          error={shown('password')}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <Field
          label="Repite la contraseña"
          testID="campo-repetir"
          value={confirm}
          onChangeText={setConfirm}
          error={shown('confirm')}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        {error ? <Notice text={error} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bottom: { paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
});
