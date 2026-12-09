import { useState } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { fonts, radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

export type FieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  /** Shown under the field and announced; turns the border red. */
  error?: string | null;
  hint?: string;
};

export function Field({ label, error, hint, multiline, onFocus, onBlur, ...rest }: FieldProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const border = error ? colors.danger : focused ? colors.focus : colors.border;
  return (
    <View style={styles.wrap}>
      <Txt variant="meta" weight="semibold" color="textSoft">
        {label}
      </Txt>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        placeholderTextColor={colors.textMuted}
        multiline={multiline}
        maxFontSizeMultiplier={2}
        {...rest}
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
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: border,
            borderWidth: focused || error ? 2 : 1,
          },
        ]}
      />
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
});
