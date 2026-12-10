import { ArrowUp, Camera, Images, MessageSquareQuote, Plus, X } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import type { AttachmentControls } from '@/attachments/use-attachments';
import type { SavedReply } from '@/data';
import { fonts, radius, space, touchTarget, useTheme } from '@/theme';
import { Txt } from '@/ui';

import { PhotoStrip } from './photo-tray';
import { SavedRepliesPicker } from './saved-replies';

export type ComposerMode = { id: string; label: string; placeholder: string };

/**
 * Where a reply is written. `onSend` rejects with a message in the person's words; the text stays for a retry.
 * With `modes`, the support team chooses between answering the client and leaving an internal note: the choice is
 * always in sight, because a note sent to the client by mistake cannot be taken back.
 */
export function Composer({
  placeholder,
  modes,
  photos,
  savedReplies,
  onSend,
}: {
  placeholder: string;
  modes?: readonly ComposerMode[];
  /** The photos of each mode (a reply and a note are separate drafts). Without it there is no photo button. */
  photos?: Readonly<Record<string, AttachmentControls>>;
  /** The team's saved replies; with them the menu offers to insert one. */
  savedReplies?: SavedReply[];
  onSend: (text: string, mode: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  const [mode, setMode] = useState(modes?.[0]?.id ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hint = modes?.find(item => item.id === mode)?.placeholder ?? placeholder;
  const attachments = photos?.[mode];
  const canAttach = Boolean(attachments && attachments.configured && !attachments.full);
  const hasMenu = canAttach || Boolean(savedReplies);
  const ready = text.trim().length > 0 && !busy && !attachments?.blocked;

  async function send() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(text.trim(), mode);
      setText('');
      attachments?.reset();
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
      {attachments ? <PhotoStrip controls={attachments} /> : null}
      {menu ? (
        <View style={styles.menu}>
          {canAttach && attachments ? (
            <>
              <MenuItem
                icon={<Camera size={18} color={colors.text} />}
                label="Tomar foto"
                onPress={() => {
                  setMenu(false);
                  void attachments.takePhoto();
                }}
              />
              <MenuItem
                icon={<Images size={18} color={colors.text} />}
                label="Galería"
                onPress={() => {
                  setMenu(false);
                  void attachments.choosePhotos();
                }}
              />
            </>
          ) : null}
          {savedReplies ? (
            <MenuItem
              icon={<MessageSquareQuote size={18} color={colors.text} />}
              label="Respuesta guardada"
              onPress={() => {
                setMenu(false);
                setPicking(true);
              }}
            />
          ) : null}
        </View>
      ) : null}
      <View style={styles.row}>
        {hasMenu ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={menu ? 'Cerrar opciones' : 'Más opciones: fotos y respuestas guardadas'}
            accessibilityState={{ expanded: menu }}
            disabled={busy}
            onPress={() => setMenu(value => !value)}
            style={[styles.attach, { borderColor: colors.border }]}
          >
            {menu ? <X size={20} color={colors.text} /> : <Plus size={22} color={colors.text} />}
          </Pressable>
        ) : null}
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
      {savedReplies && picking ? (
        <SavedRepliesPicker
          visible
          replies={savedReplies}
          onClose={() => setPicking(false)}
          onInsert={body => {
            setText(current => (current.trim() ? `${current.trimEnd()}\n\n${body}` : body));
            setPicking(false);
          }}
        />
      ) : null}
    </View>
  );
}

function MenuItem({ icon, label, onPress }: { icon: ReactNode; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === 'Galería' ? 'Elegir fotos de la galería' : label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuItem,
        { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceHover : colors.surface },
      ]}
    >
      {icon}
      <Txt variant="meta" weight="semibold">
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  menu: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  menuItem: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  attach: {
    width: touchTarget,
    height: touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: touchTarget / 2,
  },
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
