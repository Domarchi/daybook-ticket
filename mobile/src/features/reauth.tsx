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
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await request('/api/security', {
        method: 'POST',
        body: { action: 'reauthenticate', password },
        schema: statusSchema,
      });
      setPassword('');
      if (result.data?.fresh === false)
        setError(
          'Tu cuenta usa doble factor: confirma tu identidad en la web, en Seguridad, y vuelve a intentarlo aquí dentro de 5 minutos.',
        );
      else onVerified();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos verificar tu contraseña.');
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
          disabled={!password}
          onPress={() => void verify()}
        />
      }
    >
      <Txt color="textMuted">
        Esta acción cambia el acceso de otras personas. Escribe tu contraseña para continuar; vale por 5 minutos en este
        teléfono.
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
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}
