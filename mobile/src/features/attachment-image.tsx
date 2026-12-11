import { Image } from 'expo-image';
import { ImageOff, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Message } from '@/data';
import { useSession, workspacePath } from '@/session';
import { radius, space, useTheme } from '@/theme';
import { IconButton, Txt } from '@/ui';

type Attachment = Message['attachments'][number];
type Source = { uri: string; headers: Record<string, string> };

/** Types Daybook shows as a picture (the rest stay a file name). */
export function isPicture(file: Pick<Attachment, 'contentType'>) {
  return ['image/jpeg', 'image/png', 'image/webp'].includes(file.contentType);
}

/** The private address of a picture with the session headers, resolved for the open workspace. */
function useSource(id: string): Source | null {
  const { api, state } = useSession();
  const workspaceId = state.status === 'signed-in' ? state.workspace.id : null;
  const [source, setSource] = useState<Source | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    void api.source(workspacePath(`/api/attachments/${id}/preview`, workspaceId)).then(value => {
      if (active) setSource(value);
    });
    return () => {
      active = false;
    };
  }, [api, workspaceId, id]);
  return source;
}

/** A photo inside a message: a thumbnail that opens full screen. Only the people who can see the ticket load it. */
export function AttachmentImage({ file }: { file: Attachment }) {
  const { colors } = useTheme();
  const source = useSource(file.id);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={`Foto ${file.name}. Toca para verla completa.`}
        disabled={failed}
        onPress={() => setOpen(true)}
        style={[styles.thumb, { backgroundColor: colors.surfaceMuted, borderColor: colors.borderSubtle }]}
      >
        {failed ? (
          <View style={styles.failed}>
            <ImageOff size={22} color={colors.textMuted} />
            <Txt variant="caption" color="textMuted">
              No se pudo cargar
            </Txt>
          </View>
        ) : source ? (
          <Image
            source={source}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={150}
            cachePolicy="memory"
            onError={() => setFailed(true)}
          />
        ) : null}
      </Pressable>
      <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <SafeAreaView style={styles.viewer}>
          <View style={styles.viewerTop}>
            <Txt variant="meta" numberOfLines={1} style={styles.viewerName}>
              {file.name}
            </Txt>
            <IconButton label="Cerrar foto" onPress={() => setOpen(false)}>
              <X size={24} color="#ffffff" />
            </IconButton>
          </View>
          {source ? (
            <Image
              source={source}
              style={styles.full}
              contentFit="contain"
              cachePolicy="memory"
              accessibilityLabel={`Foto ${file.name}`}
            />
          ) : null}
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  thumb: {
    width: 200,
    height: 150,
    maxWidth: '100%',
    borderRadius: radius.control,
    borderWidth: 1,
    overflow: 'hidden',
  },
  failed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  viewer: { flex: 1, backgroundColor: '#000000' },
  viewerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingLeft: space[4],
    paddingRight: space[2],
  },
  viewerName: { flex: 1, color: '#ffffff' },
  full: { flex: 1 },
});
