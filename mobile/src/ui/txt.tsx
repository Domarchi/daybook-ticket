import { Text, type TextProps } from 'react-native';

import { fonts, type ColorName, type FontName, type TypeName, type, useTheme } from '@/theme';

export type TxtProps = TextProps & {
  variant?: TypeName;
  weight?: FontName;
  color?: ColorName;
};

/**
 * All text in the app. It follows the system font size, capped at twice the design size so a single line of
 * interface never pushes its row off the screen.
 */
export function Txt({ variant = 'body', weight = 'regular', color = 'text', style, ...rest }: TxtProps) {
  const { colors } = useTheme();
  return (
    <Text
      maxFontSizeMultiplier={2}
      {...rest}
      style={[type[variant], { fontFamily: fonts[weight], color: colors[color] }, style]}
    />
  );
}
