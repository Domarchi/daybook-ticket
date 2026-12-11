import { useRef, useState } from 'react';
import { z } from 'zod';

import { ApiError } from '@/api/client';
import { useWorkspace } from '@/data';
import { Button, Field, Notice, Sheet, Txt } from '@/ui';

/** The person closed the password sheet: the action simply does not happen, with no error to show. */
export class Cancelled extends Error {
  constructor() {
    super('Cancelaste la verificación.');
    this.name = 'Cancelled';
  }
}

const statusSchema = z.object({ fresh: z.boolean().optional() }).passthrough();

/**
 * Sensitive actions (inviting, changing someone's access) need the person to have confirmed their password in the
 * last minutes, as on the web. `run` tries the action; when the server answers 428 it asks for the password once,
 * records the proof with `POST /api/security` and tries again. Render `sheet` in the screen.
 */
export function useSensitive() {
  const waiting = useRef<{ resolve: () => void; reject: (cause: Error) => void } | null>(null);
  const [asking, setAsking] = useState(false);

  async function run<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await task();
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.status === 428)) throw cause;
      await new Promise<void>((resolve, reject) => {
        waiting.current = { resolve, reject };
        setAsking(true);
      });
      return task();
    }
  }

  const finish = (cause?: Error) => {
    const current = waiting.current;
    waiting.current = null;
    setAsking(false);
    if (cause) current?.reject(cause);
    else current?.resolve();
  };

  const sheet = asking ? <ReauthSheet onVerified={() => finish()} onCancel={() => finish(new Cancelled())} /> : null;
  return { run, sheet };
}

function ReauthSheet({ onVerified, onCancel }: { onVerified: () => void; onCancel: () => void }) {
  const { request } = useWorkspace();
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    if (step === 'password' ? !password : !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (step === 'password') {
        const result = await request('/api/security', {
          method: 'POST',
          body: { action: 'reauthenticate', password },
          schema: statusSchema,
        });
        setPassword('');
        // With two-step verification on, the password alone is not enough: the code comes next.
        if (result.data?.fresh === false) setStep('code');
        else onVerified();
        return;
      }
      await request(recovery ? '/api/auth/two-factor/verify-backup-code' : '/api/auth/two-factor/verify-totp', {
        method: 'POST',
        body: { code: code.trim() },
      });
      const status = await request('/api/security', { schema: statusSchema });
      setCode('');
      if (status.data?.fresh === false) setError('No pudimos confirmar tu identidad. Inténtalo de nuevo.');
      else onVerified();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos verificar tu identidad.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible
      title="Confirma que eres tú"
      onClose={onCancel}
      footer={
        <Button
          label={busy ? 'Verificando' : 'Continuar'}
          busy={busy}
          disabled={step === 'password' ? !password : !code.trim()}
          onPress={() => void verify()}
        />
      }
    >
      {step === 'password' ? (
        <>
          <Txt color="textMuted">
            Esta acción es sensible. Escribe tu contraseña para continuar; vale por 5 minutos en este teléfono.
          </Txt>
          <Field
            label="Tu contraseña"
            testID="campo-verificar"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={() => void verify()}
            editable={!busy}
            autoFocus
          />
        </>
      ) : (
        <>
          <Txt color="textMuted">
            {recovery
              ? 'Escribe uno de tus códigos de recuperación. Cada código sirve una sola vez.'
              : 'Escribe el código de 6 dígitos de tu aplicación autenticadora.'}
          </Txt>
          <Field
            label={recovery ? 'Código de recuperación' : 'Código de 6 dígitos'}
            testID="campo-verificar-codigo"
            value={code}
            onChangeText={setCode}
            keyboardType={recovery ? 'default' : 'number-pad'}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={recovery ? 'off' : 'one-time-code'}
            textContentType={recovery ? 'none' : 'oneTimeCode'}
            returnKeyType="go"
            onSubmitEditing={() => void verify()}
            editable={!busy}
            autoFocus
          />
          <Button
            label={recovery ? 'Usar la aplicación autenticadora' : 'Usar un código de recuperación'}
            variant="secondary"
            onPress={() => {
              setRecovery(!recovery);
              setCode('');
              setError(null);
            }}
          />
        </>
      )}
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}
