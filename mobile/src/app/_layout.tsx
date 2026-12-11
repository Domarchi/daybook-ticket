import {
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
  Geist_700Bold,
  useFonts,
} from '@expo-google-fonts/geist';
import { GeistMono_500Medium } from '@expo-google-fonts/geist-mono';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SessionProvider, createSessionServices, useSession, type SessionServices } from '@/session';
import { ThemeProvider, useTheme } from '@/theme';
import { Notice, Screen } from '@/ui';

SplashScreen.preventAutoHideAsync();

/** The services need the site address; a build without it explains itself instead of closing. */
function buildServices(): SessionServices | Error {
  try {
    return createSessionServices();
  } catch (error) {
    return error instanceof Error ? error : new Error('La app no está configurada.');
  }
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
    GeistMono_500Medium,
  });
  const [services] = useState(buildServices);

  useEffect(() => {
    // A font that fails to load must not leave the person on the splash: the system font takes over.
    if (loaded || error) SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        {services instanceof Error ? (
          <Screen>
            <Notice text={services.message} />
          </Screen>
        ) : (
          <SessionProvider services={services}>
            <Screens />
          </SessionProvider>
        )}
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Screens() {
  const { colors, scheme } = useTheme();
  const { state } = useSession();
  const signedIn = state.status === 'signed-in';
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="entrar" />
          <Stack.Screen name="activar" />
          <Stack.Screen name="nueva-contrasena" />
        </Stack.Protected>
      </Stack>
    </>
  );
}
