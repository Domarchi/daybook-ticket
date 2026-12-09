import { ArrowUp } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { fonts, space, useTheme } from '@/theme';
import { Txt } from '@/ui';

/** Where a reply is written. `onSend` rejects with a message in the person's words; the text stays for a retry. */
export function Composer({ placeholder, onSend }: { placeholder: string; onSend: (text: string) => Promise<void> }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = text.trim().length > 0 && !busy;

  async function send() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(text.trim());
      setText('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos enviar tu mensaje.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.base, { backgroundColor: colors.surface, borderTopColor: colors.borderSubtle }]}>
      {error ? (
        <Txt variant="meta" color="danger" accessibilityLiveRegion="assertive" style={styles.error}>
          {error}
        </Txt>
      ) : null}
      <View style={styles.row}>
        <TextInput
          accessibilityLabel={placeholder}
          testID="campo-respuesta"
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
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
  base: { gap: 6, paddingTop: 10, paddingBottom: space[3], paddingHorizontal: space[3], borderTopWidth: 1 },
  error: { paddingHorizontal: space[1] },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: space[2] },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 132,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 22,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  send: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  inactive: { opacity: 0.4 },
});
