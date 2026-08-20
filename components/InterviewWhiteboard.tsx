'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
// Excalidraw's stylesheet is imported in app/layout.tsx — see the note there.
import {
  boardFingerprint,
  extractSceneGraph,
  type RawBoardElement,
} from '@/lib/interview/board';
import type { BoardSnapshot } from '@/lib/interview/types';

// Excalidraw touches `window` at module scope, so it can never be server-rendered.
const Excalidraw = dynamic(
  async () => (await import('@excalidraw/excalidraw')).Excalidraw,
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
        Loading whiteboard…
      </div>
    ),
  },
);

/**
 * How long the candidate must stop drawing before we re-read the board.
 *
 * Excalidraw fires `onChange` on every pointer move, so extraction has to be
 * debounced. Long enough to avoid re-parsing mid-stroke, short enough that the
 * interviewer notices a new box before the candidate finishes explaining it.
 */
const EXTRACT_DEBOUNCE_MS = 600;

type InterviewWhiteboardProps = {
  /** Fires only when the board's *meaning* changed — not on pan, zoom, or drag. */
  onBoardChange: (board: BoardSnapshot) => void;
};

function useSystemTheme(): 'light' | 'dark' {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => setTheme(query.matches ? 'dark' : 'light');
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return theme;
}

export function InterviewWhiteboard({ onBoardChange }: InterviewWhiteboardProps) {
  const theme = useSystemTheme();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fingerprintRef = useRef<string>('');
  const versionRef = useRef(0);

  // Held in a ref so the debounce timer always reads the newest callback
  // without resubscribing Excalidraw's onChange on every parent render.
  const onBoardChangeRef = useRef(onBoardChange);
  useEffect(() => {
    onBoardChangeRef.current = onBoardChange;
  }, [onBoardChange]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const handleChange = useCallback((rawElements: readonly unknown[]) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const elements = rawElements as readonly RawBoardElement[];
      const candidate = extractSceneGraph(elements, versionRef.current);
      const fingerprint = boardFingerprint(candidate);

      // Moving a box around changes the element list but not the design, and
      // must not burn a control-plane call.
      if (fingerprint === fingerprintRef.current) return;

      fingerprintRef.current = fingerprint;
      versionRef.current += 1;
      onBoardChangeRef.current({ ...candidate, version: versionRef.current });
    }, EXTRACT_DEBOUNCE_MS);
  }, []);

  return (
    <div className="excalidraw-host h-full w-full overflow-hidden rounded-2xl border border-border bg-card">
      <Excalidraw
        theme={theme}
        onChange={handleChange}
        initialData={{
          appState: { currentItemFontFamily: 2, viewModeEnabled: false },
          scrollToContent: true,
        }}
        UIOptions={{
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            export: false,
            saveAsImage: false,
            toggleTheme: false,
          },
        }}
      />
    </div>
  );
}
