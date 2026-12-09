import { Eye, EyeOff } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { fonts, radius, space, touchTarget, useTheme } from '@/theme';

import { IconButton } from './icon-button';
import { Txt } from './txt';

export type FieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  /** Shown under the field and announced; turns the border red. */
  error?: string | null;
  hint?: string;
};

/**
 * A labelled text field. A secret field (`secureTextEntry`) gets a button to show what was typed: on a phone
 * keyboard a hidden password is easy to get wrong, and the person has no other way to check it.
 */
export function Field({
  label,
  error,
  hint,
  multiline,
  onFocus,
  onBlur,
  secureTextEntry,
  keyboardType,
  ...rest
}: FieldProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const secret = Boolean(secureTextEntry);
  const border = error ? colors.danger : focused ? colors.focus : colors.border;
  return (
    <View style={styles.wrap}>
      <Txt variant="meta" weight="semibold" color="textSoft">
        {label}
      </Txt>
      <View>
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.textMuted}
          multiline={multiline}
          maxFontSizeMultiplier={2}
          {...rest}
          secureTextEntry={secret && !revealed}
          // Shown or hidden, a secret is never offered to the keyboard's suggestions or its dictionary.
          keyboardType={secret && revealed && Platform.OS === 'android' ? 'visible-password' : keyboardType}
          onFocus={event => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={event => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            styles.input,
            multiline && styles.multiline,
            secret && styles.withToggle,
            {
              color: colors.text,
              backgroundColor: colors.surface,
              borderColor: border,
              borderWidth: focused || error ? 2 : 1,
            },
          ]}
        />
        {secret ? (
          <View style={styles.toggle}>
            <IconButton
              label={revealed ? `Ocultar ${label.toLowerCase()}` : `Mostrar ${label.toLowerCase()}`}
              onPress={() => setRevealed(value => !value)}
            >
              {revealed ? <EyeOff size={22} color={colors.textSoft} /> : <Eye size={22} color={colors.textSoft} />}
            </IconButton>
          </View>
        ) : null}
      </View>
      {error ? (
        <Txt variant="meta" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : hint ? (
        <Txt variant="meta" color="textMuted">
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  input: {
    minHeight: 48,
    paddingHorizontal: space[3],
    borderRadius: radius.control,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  multiline: { minHeight: 112, paddingVertical: space[3], textAlignVertical: 'top' },
  withToggle: { paddingRight: touchTarget + space[1] },
  toggle: { position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center' },
});
