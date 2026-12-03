'use client';
import { useSyncExternalStore } from 'react';
import { useMediaQuery } from './use-media-query';

/** A touch phone or tablet with no mouse: keyboard shortcuts mean nothing there, so their hints are hidden. */
export const TOUCH_ONLY_QUERY = '(hover: none) and (pointer: coarse)';
const isApplePlatform = () => /Mac|iPhone|iPad/i.test(navigator.userAgent);
const noSubscription = () => () => {};

/**
 * Which keyboard hints to show: none on a touch-only device, «⌘» on Apple and «Ctrl» elsewhere (the handlers accept
 * both). The server and the first hydration pass show the desktop hints for a non-Apple computer.
 */
export function useKeyboardHints(): { show: boolean; mod: '⌘' | 'Ctrl' } {
  const touchOnly = useMediaQuery(TOUCH_ONLY_QUERY);
  const apple = useSyncExternalStore(noSubscription, isApplePlatform, () => false);
  return { show: !touchOnly, mod: apple ? '⌘' : 'Ctrl' };
}
