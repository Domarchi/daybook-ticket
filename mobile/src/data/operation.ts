import * as Crypto from 'expo-crypto';
import { useRef } from 'react';

/**
 * The server uses `operationId` to recognise a repeated send: the same id with the same content is answered once.
 * So a retry of the same draft reuses its id, and any change to the content gets a new one.
 */
export function useOperationId() {
  const last = useRef<{ id: string; content: string } | null>(null);
  return (content: string): string => {
    if (last.current?.content !== content) last.current = { id: Crypto.randomUUID(), content };
    return last.current.id;
  };
}
