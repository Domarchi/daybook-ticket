import { contactPhoneProblem } from '@shared/contact-phone';
import { Phone } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { useWorkspace } from '@/data';
import { radius, space, useTheme } from '@/theme';
import { Button, Field, Notice, Txt } from '@/ui';

const answerSchema = z.object({ phone: z.string(), phoneConfirmedAt: z.string().nullish() });

/**
 * «Confirma tu celular»: asked once, the first time a client comes in. Support uses the number to reach the person
 * about their tickets, so it has to be the current one.
 */
export function ConfirmPhone({ phone }: { phone: string }) {
  const { request, refresh } = useWorkspace();
  const { colors } = useTheme();
  const [value, setValue] = useState(phone);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const problem = contactPhoneProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await request('/api/contact-phone', { method: 'PUT', body: { phone: value }, schema: answerSchema });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar tu celular.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.base, { backgroundColor: colors.surfaceRaised, borderColor: colors.brand }]}>
      <View style={styles.heading}>
        <Phone size={20} color={colors.brand} />
        <Txt variant="heading" weight="semibold" accessibilityRole="header">
          Confirma tu celular
        </Txt>
      </View>
      <Txt color="textSoft">
        Revisa que este sea tu celular actual. Si cambió, corrígelo: el equipo de soporte lo usa para contactarte por
        tus tickets.
      </Txt>
      <Field
        label="Celular"
        testID="campo-celular"
        value={value}
        onChangeText={setValue}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="+56 9 1234 5678"
        error={error && !error.startsWith('No pudimos') ? error : null}
        editable={!busy}
      />
      {error?.startsWith('No pudimos') ? <Notice text={error} /> : null}
      <Button label={busy ? 'Guardando' : 'Confirmar celular'} busy={busy} onPress={() => void submit()} />
    </View>
  );
}

const styles = StyleSheet.create({
  base: { gap: space[3], padding: space[4], borderWidth: 1, borderLeftWidth: 4, borderRadius: radius.card },
  heading: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
});
