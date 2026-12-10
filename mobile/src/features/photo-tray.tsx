import { Image } from 'expo-image';
import { AlertCircle, Camera, Images, X } from 'lucide-react-native';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { AttachmentControls, DraftPhoto } from '@/attachments/use-attachments';
import { radius, space, useTheme } from '@/theme';
import { Button, Txt } from '@/ui';

/** The photos chosen for a message, as thumbnails that show how much has gone up, each with a way to remove it. */
export function PhotoStrip({ controls }: { controls: AttachmentControls }) {
  if (!controls.photos.length && !controls.error) return null;
  return (
    <View style={styles.strip}>
      {controls.photos.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
          {controls.photos.map(photo => (
            <Thumb key={photo.key} photo={photo} onRemove={() => void controls.remove(photo.key)} />
          ))}
        </ScrollView>
      ) : null}
      {controls.error ? (
        <Txt variant="meta" color="danger" accessibilityLiveRegion="polite">
          {controls.error}
        </Txt>
      ) : null}
    </View>
  );
}

function Thumb({ photo, onRemove }: { photo: DraftPhoto; onRemove: () => void }) {
  const { colors } = useTheme();
  const state =
    photo.status === 'uploading'
      ? `subiendo, ${photo.progress} %`
      : photo.status === 'failed'
        ? 'no se pudo subir'
        : 'lista';
  return (
    <View
      style={[styles.thumb, { borderColor: photo.status === 'failed' ? colors.danger : colors.borderSubtle }]}
      accessible
      accessibilityLabel={`Foto ${photo.name}, ${state}`}
    >
      <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      {photo.status === 'uploading' ? (
        <View style={[StyleSheet.absoluteFill, styles.veil]}>
          <ActivityIndicator color="#ffffff" />
          <Txt variant="caption" weight="semibold" style={styles.veilText}>
            {photo.progress} %
          </Txt>
        </View>
      ) : photo.status === 'failed' ? (
        <View style={[StyleSheet.absoluteFill, styles.veil]}>
          <AlertCircle size={22} color="#ffffff" />
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Quitar la foto ${photo.name}`}
        hitSlop={10}
        onPress={onRemove}
        style={[styles.remove, { backgroundColor: colors.action }]}
      >
        <X size={14} color={colors.actionText} />
      </Pressable>
    </View>
  );
}

/** «Tomar foto» and «Elegir de la galería», for a form. Says why when this Daybook cannot receive photos. */
export function PhotoButtons({ controls }: { controls: AttachmentControls }) {
  const { colors } = useTheme();
  if (controls.configured === false)
    return (
      <Txt variant="meta" color="textMuted">
        Este espacio todavía no recibe fotos. Describe lo que ves en el texto.
      </Txt>
    );
  const disabled = controls.configured === null || controls.full;
  return (
    <View style={styles.buttons}>
      <View style={styles.fill}>
        <Button
          label="Tomar foto"
          variant="secondary"
          disabled={disabled}
          icon={<Camera size={20} color={colors.text} />}
          onPress={() => void controls.takePhoto()}
        />
      </View>
      <View style={styles.fill}>
        <Button
          label="Galería"
          accessibilityLabel="Elegir fotos de la galería"
          variant="secondary"
          disabled={disabled}
          icon={<Images size={20} color={colors.text} />}
          onPress={() => void controls.choosePhotos()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { gap: space[2] },
  thumbs: { gap: space[2] },
  thumb: { width: 72, height: 72, borderRadius: radius.control, borderWidth: 1, overflow: 'hidden' },
  veil: { alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: 'rgba(0,0,0,0.55)' },
  veilText: { color: '#ffffff' },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttons: { flexDirection: 'row', gap: space[3] },
  fill: { flex: 1 },
});
