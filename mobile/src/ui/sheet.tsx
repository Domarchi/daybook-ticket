import { X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { radius, space, useTheme } from '@/theme';

import { IconButton } from './icon-button';
import { Txt } from './txt';

/** A panel that slides up from the bottom with a title, for a short task on top of the current screen. */
export function Sheet({
  visible,
  title,
  onClose,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Fixed under the scrolling content (the main button). */
  footer?: ReactNode;
}) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessibilityLabel={`Cerrar ${title.toLowerCase()}`} style={styles.scrim} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: bottom + space[4] }]}>
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          <View style={styles.header}>
            <Txt variant="heading" weight="semibold" accessibilityRole="header" style={styles.fill}>
              {title}
            </Txt>
            <IconButton label="Cerrar" onPress={onClose}>
              <X size={22} color={colors.text} />
            </IconButton>
          </View>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { flex: 1, backgroundColor: 'rgba(17, 18, 15, 0.56)' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 10 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: radius.pill },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8 },
  content: { gap: space[4], paddingHorizontal: 20, paddingTop: space[2], paddingBottom: space[2] },
  footer: { paddingHorizontal: 20, paddingTop: space[3] },
});
