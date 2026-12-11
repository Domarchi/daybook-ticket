import { createContext, useContext, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { colors, type Palette, type Scheme } from './tokens';

export * from './tokens';
export { brand } from './brand';

type Theme = { scheme: Scheme; colors: Palette };

const ThemeContext = createContext<Theme>({ scheme: 'light', colors: colors.light });

/** Follows the phone's light or dark setting. `scheme` forces one, for previews and tests. */
export function ThemeProvider({ scheme, children }: { scheme?: Scheme; children: ReactNode }) {
  const system = useColorScheme();
  const resolved: Scheme = scheme ?? (system === 'dark' ? 'dark' : 'light');
  return (
    <ThemeContext.Provider value={{ scheme: resolved, colors: colors[resolved] }}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
