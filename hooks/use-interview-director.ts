'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentState } from 'agora-agent-client-toolkit';
import { EMPTY_BOARD, diffBoards, isSubstantiveDiff } from '@/lib/interview/board';
import { phaseForElapsed } from '@/lib/interview/prompts';
import {
  INTERVIEW_PHASES,
  type BoardPushRequest,
  type BoardPushResponse,
  type BoardSnapshot,
  type InterviewPhase,
} from '@/lib/interview/types';

/**
 * Wait for the candidate to settle before spending a control-plane call.
 * Stacks on top of the whiteboard's own extraction debounce.
 */
const PUSH_DEBOUNCE_MS = 900;

/** Nobody has spoken for this long → the candidate is drawing in silence. */
const SILENCE_BEFORE_NUDGE_MS = 14_000;

/** Floor between proactive interjections, so the interviewer isn't a nag. */
const NUDGE_COOLDOWN_MS = 60_000;

export type DirectorStatus = 'idle' | 'syncing' | 'synced' | 'error';

interface PushOptions {
  /** Also ask the agent to speak up about what just changed. */
  nudge: boolean;
  /** Set when this push accompanies a stage transition. */
  phaseChangedTo: InterviewPhase | null;
  /** Guards the throttle retry against looping. */
  attempt?: number;
}

export interface InterviewDirectorOptions {
  agentId: string | undefined;
  channel: string;
  questionId: string;
  durationMin: number;
  /** Wall-clock start of the interview. */
  startedAt: number;
  /** Latest semantic board snapshot from the whiteboard. */
  board: BoardSnapshot;
  /** Last time either party spoke — gates proactive interjections. */
  lastVoiceActivityAt: number;
  agentState: AgentState | null;
  enabled: boolean;
}

export interface InterviewDirectorResult {
  phase: InterviewPhase;
  elapsedMs: number;
  status: DirectorStatus;
  /** Board version the agent has actually been told about. */
  syncedVersion: number;
  lastNudgeAt: number | null;
  /** Manually hand control of the stage to the interviewer. */
  advancePhase: (next: InterviewPhase) => void;
}

/**
 * Drives everything the agent knows about the interview that isn't speech:
 * the whiteboard, the clock, and the current stage.
 *
 * Two distinct triggers push context to the running agent:
 *   1. the board changed meaningfully (debounced), and
 *   2. the interview crossed into a new stage (immediate).
 *
 * On top of a push it may also ask the agent to speak up — but only when the
 * candidate has genuinely gone quiet, so the interjection lands in a gap rather
 * than on top of them.
 */
export function useInterviewDirector({
  agentId,
  channel,
  questionId,
  durationMin,
  startedAt,
  board,
  lastVoiceActivityAt,
  agentState,
  enabled,
}: InterviewDirectorOptions): InterviewDirectorResult {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [phase, setPhase] = useState<InterviewPhase>('intro');
  const [status, setStatus] = useState<DirectorStatus>('idle');
  const [syncedVersion, setSyncedVersion] = useState(0);
  const [lastNudgeAt, setLastNudgeAt] = useState<number | null>(null);

  // Board the agent was last told about — the baseline every diff is computed
  // against, so a diff is never lost to a push that failed or was skipped.
  const lastPushedBoardRef = useRef<BoardSnapshot>(EMPTY_BOARD);
  const lastNudgeAtRef = useRef(0);
  const inFlightRef = useRef(false);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Mirrors `phase` for the clock tick, which must compare and act outside of a
  // state updater — updaters are re-invoked in StrictMode and would double-push.
  const phaseRef = useRef<InterviewPhase>('intro');

  // Live values read at push time rather than captured in the debounce closure.
  const latestRef = useRef({
    board,
    phase,
    elapsedMs,
    lastVoiceActivityAt,
    agentState,
    agentId,
  });
  latestRef.current = {
    board,
    phase,
    elapsedMs,
    lastVoiceActivityAt,
    agentState,
    agentId,
  };

  // The explicit annotation is load-bearing: `push` retries itself, and without
  // it TypeScript can't resolve the self-reference inside its own initializer.
  const push: (options: PushOptions) => Promise<void> = useCallback(
    async (options: PushOptions) => {
      const current = latestRef.current;
      if (!current.agentId) return;

      // Never overlap pushes: the second would compute its diff against a
      // baseline the first hasn't committed yet.
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setStatus('syncing');

      const snapshot = current.board;
      const diff = diffBoards(lastPushedBoardRef.current, snapshot);

      const payload: BoardPushRequest = {
        agent_id: current.agentId,
        channel_name: channel,
        question_id: questionId,
        phase: options.phaseChangedTo ?? current.phase,
        elapsed_ms: current.elapsedMs,
        duration_min: durationMin,
        board: snapshot,
        diff,
        nudge: options.nudge,
        phase_changed_to: options.phaseChangedTo,
      };

      try {
        const response = await fetch('/api/interview/board', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const result = (await response.json()) as BoardPushResponse;

        if (!response.ok || !result.ok) {
          setStatus('error');
          return;
        }

        if (result.pushed) {
          lastPushedBoardRef.current = snapshot;
          setSyncedVersion(snapshot.version);
          setStatus('synced');
        } else {
          // The server throttled this call. Nothing else will re-trigger the
          // effect (the board hasn't changed again), so retry once — otherwise
          // this snapshot would never reach the agent.
          const attempt = options.attempt ?? 0;
          if (attempt < 2) {
            if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
            retryTimerRef.current = setTimeout(() => {
              void push({ ...options, attempt: attempt + 1 });
            }, 1500);
          }
        }
        if (result.nudged) {
          lastNudgeAtRef.current = Date.now();
          setLastNudgeAt(lastNudgeAtRef.current);
        }
      } catch (error) {
        console.error('[interview] Board sync failed:', error);
        setStatus('error');
      } finally {
        inFlightRef.current = false;
      }
    },
    [channel, durationMin, questionId],
  );

  // Interview clock. Also owns automatic stage transitions.
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      const nextElapsed = Date.now() - startedAt;
      setElapsedMs(nextElapsed);

      const nextPhase = phaseForElapsed(nextElapsed, durationMin);
      // Stages only ever move forward. Without this, manually skipping ahead
      // would be undone a second later when the clock recomputes the stage
      // the elapsed time alone implies.
      if (
        INTERVIEW_PHASES.indexOf(nextPhase) <=
        INTERVIEW_PHASES.indexOf(phaseRef.current)
      ) {
        return;
      }

      const leavingIntro = phaseRef.current === 'intro';
      phaseRef.current = nextPhase;
      latestRef.current.phase = nextPhase;
      setPhase(nextPhase);

      // Push immediately so the interviewer can steer the transition rather
      // than discovering it a turn later. Leaving `intro` is the exception:
      // that fires seconds after the agent starts its greeting, and an injected
      // instruction there would talk over the problem statement.
      void push({
        nudge: false,
        phaseChangedTo: leavingIntro ? null : nextPhase,
      });
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [enabled, startedAt, durationMin, push]);

  // Board changes: debounce, then decide whether this also warrants speaking up.
  useEffect(() => {
    if (!enabled || !agentId) return;
    if (board.version === 0) return;
    if (board.version === syncedVersion) return;

    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      const current = latestRef.current;
      const diff = diffBoards(lastPushedBoardRef.current, current.board);

      const quiet =
        Date.now() - current.lastVoiceActivityAt > SILENCE_BEFORE_NUDGE_MS;
      const agentIdle =
        current.agentState !== 'speaking' && current.agentState !== 'thinking';
      const offCooldown = Date.now() - lastNudgeAtRef.current > NUDGE_COOLDOWN_MS;

      const nudge =
        quiet &&
        agentIdle &&
        offCooldown &&
        current.phase !== 'intro' &&
        isSubstantiveDiff(diff);

      void push({ nudge, phaseChangedTo: null });
    }, PUSH_DEBOUNCE_MS);

    return () => {
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    };
  }, [enabled, agentId, board, syncedVersion, push]);

  useEffect(
    () => () => {
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    [],
  );

  const advancePhase = useCallback(
    (next: InterviewPhase) => {
      // Manual override: the clock keeps running, so `phaseRef` must move too
      // or the next tick would immediately snap the stage back.
      phaseRef.current = next;
      latestRef.current.phase = next;
      setPhase(next);
      void push({ nudge: false, phaseChangedTo: next });
    },
    [push],
  );

  return {
    phase,
    elapsedMs,
    status,
    syncedVersion,
    lastNudgeAt,
    advancePhase,
  };
}
