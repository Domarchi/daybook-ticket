'use client';
// La salida de una fila de la bandeja (app/fluidez.css): primero se funde y se corre 8 px (160 ms), después su alto se
// cierra (160 ms), así la lista de abajo sube sin salto. Con movimiento reducido solo se funde, en 120 ms. Mientras sale,
// la fila sigue en la lista; el escritorio la quita de los datos cuando el servidor deja de traerla (lib/queue-overlay).
import { useCallback, useEffect, useRef, useState, type AnimationEvent } from 'react';

export const ROW_FADE_MS = 160;
export const ROW_COLLAPSE_MS = 160;
/** The whole exit: the desk waits at least this long before reloading the list, so the new list never cuts it short. */
export const ROW_EXIT_MS = ROW_FADE_MS + ROW_COLLAPSE_MS;
export const ROW_EXIT_REDUCED_MS = 120;
/**
 * How long the desk waits before reloading the list after a bulk change: the whole exit plus room for a first frame
 * that starts late on a busy page (each phase waits for its animation to end, so a late start makes it end later).
 */
export const ROW_EXIT_WAIT_MS = ROW_EXIT_MS + 280;

/** `out`: fading and sliding. `collapse`: invisible, its height closing (`height` is the row's measured height). */
export type RowExit = { phase: 'out' | 'collapse' | 'gone'; height: number };

/** What the list needs for its leaving rows: their phase, and the handler that moves them on when a phase ends. */
export type RowExits = {
  exitOf: (id: number) => RowExit | undefined;
  /** For `onAnimationEnd` of the leaving row and of its closing gap: each phase ends when its animation really ends. */
  onExitAnimationEnd: (id: number, event: AnimationEvent<HTMLElement>) => void;
};

/**
 * Each phase moves on when its CSS animation ends, so a busy main thread that starts the fade late never cuts it short.
 * A timer per phase (twice its length) is the safety net for an animation that never runs.
 */
export function useRowExit(leaving: ReadonlySet<number>, measure: (id: number) => number): RowExits {
  const [exits, setExits] = useState<ReadonlyMap<number, RowExit>>(() => new Map());
  // Rows that started or stopped leaving since the last render (a failed save brings a row back).
  let current = exits;
  const added = [...leaving].filter(id => !exits.has(id));
  const removed = [...exits.keys()].filter(id => !leaving.has(id));
  if (added.length || removed.length) {
    const next = new Map(exits);
    for (const id of removed) next.delete(id);
    for (const id of added) next.set(id, { phase: 'out', height: 0 });
    current = next;
    setExits(next);
  }
  const measured = useRef(measure);
  useEffect(() => {
    measured.current = measure;
  }, [measure]);
  const advance = useCallback((id: number, from: RowExit['phase']) => {
    setExits(previous => {
      const exit = previous.get(id);
      if (!exit || exit.phase !== from) return previous;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const next: RowExit =
        from === 'out' && !reduced ? { phase: 'collapse', height: measured.current(id) } : { phase: 'gone', height: 0 };
      return new Map(previous).set(id, next);
    });
  }, []);
  // The safety net: one timer per row and phase.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const scheduled = timers.current;
    const live = new Set<string>();
    for (const [id, exit] of exits) {
      if (exit.phase === 'gone') continue;
      const key = `${id}:${exit.phase}`;
      live.add(key);
      if (scheduled.has(key)) continue;
      const wait = exit.phase === 'out' ? 2 * Math.max(ROW_FADE_MS, ROW_EXIT_REDUCED_MS) : 2 * ROW_COLLAPSE_MS;
      scheduled.set(
        key,
        setTimeout(() => advance(id, exit.phase), wait),
      );
    }
    for (const [key, timer] of scheduled)
      if (!live.has(key)) {
        clearTimeout(timer);
        scheduled.delete(key);
      }
  }, [exits, advance]);
  useEffect(() => {
    const scheduled = timers.current;
    return () => {
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
    };
  }, []);
  const onExitAnimationEnd = useCallback(
    (id: number, event: AnimationEvent<HTMLElement>) => {
      // Only the row's own exit animations count, not one of a child (the status seal, an avatar).
      if (event.target !== event.currentTarget && !(event.target as HTMLElement).closest('.row-exit-spacer')) return;
      if (event.animationName === 'fila-sale' || event.animationName === 'fila-funde') advance(id, 'out');
      else if (event.animationName === 'fila-cierra' || event.animationName === 'tarjeta-cierra')
        advance(id, 'collapse');
    },
    [advance],
  );
  return { exitOf: id => current.get(id), onExitAnimationEnd };
}
