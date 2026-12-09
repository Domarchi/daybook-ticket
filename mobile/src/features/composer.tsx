import { ArrowUp } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { fonts, space, touchTarget, useTheme } from '@/theme';
import { Txt } from '@/ui';

export type ComposerMode = { id: string; label: string; placeholder: string };

/**
 * Where a reply is written. `onSend` rejects with a message in the person's words; the text stays for a retry.
 * With `modes`, the support team chooses between answering the client and leaving an internal note: the choice is
 * always in sight, because a note sent to the client by mistake cannot be taken back.
 */
export function Composer({
  placeholder,
  modes,
  onSend,
}: {
  placeholder: string;
  modes?: readonly ComposerMode[];
  onSend: (text: string, mode: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  const [mode, setMode] = useState(modes?.[0]?.id ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hint = modes?.find(item => item.id === mode)?.placeholder ?? placeholder;
  const ready = text.trim().length > 0 && !busy;

  async function send() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(text.trim(), mode);
      setText('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos enviar tu mensaje.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.base, { backgroundColor: colors.surface, borderTopColor: colors.borderSubtle }]}>
      {modes ? (
        <View style={[styles.modes, { backgroundColor: colors.surfaceMuted }]}>
          {modes.map(item => {
            const selected = item.id === mode;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                disabled={busy}
                onPress={() => setMode(item.id)}
                style={[styles.mode, selected && { backgroundColor: colors.surface }]}
              >
                <Txt variant="meta" weight={selected ? 'semibold' : 'medium'} color={selected ? 'text' : 'textSoft'}>
                  {item.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {error ? (
        <Txt variant="meta" color="danger" accessibilityLiveRegion="assertive" style={styles.error}>
          {error}
        </Txt>
      ) : null}
      <View style={styles.row}>
        <TextInput
          accessibilityLabel={hint}
          testID="campo-respuesta"
          value={text}
          onChangeText={setText}
          placeholder={hint}
          placeholderTextColor={colors.textMuted}
          multiline
          maxFontSizeMultiplier={2}
          editable={!busy}
          style={[styles.input, { color: colors.text, backgroundColor: colors.bg, borderColor: colors.border }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Enviar"
          accessibilityState={{ disabled: !ready, busy }}
          disabled={!ready}
          onPress={() => void send()}
          style={[styles.send, { backgroundColor: colors.action }, !ready && styles.inactive]}
        >
          {busy ? <ActivityIndicator color={colors.actionText} /> : <ArrowUp size={20} color={colors.actionText} />}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { gap: space[2], paddingTop: 10, paddingBottom: space[3], paddingHorizontal: space[3], borderTopWidth: 1 },
  modes: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 10 },
  mode: { flex: 1, minHeight: touchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  error: { paddingHorizontal: space[1] },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: space[2] },
  input: {
    flex: 1,
    minHeight: touchTarget,
    maxHeight: 132,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: touchTarget / 2,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  send: {
    width: touchTarget,
    height: touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: touchTarget / 2,
  },
  inactive: { opacity: 0.4 },
});
