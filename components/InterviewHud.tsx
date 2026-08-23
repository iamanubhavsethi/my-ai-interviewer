'use client';

import { Check, Eye, Loader2, TriangleAlert } from 'lucide-react';
import { PHASE_LABELS } from '@/lib/interview/prompts';
import {
  INTERVIEW_DURATION_MIN,
  INTERVIEW_PHASES,
  type InterviewPhase,
} from '@/lib/interview/types';
import type { DirectorStatus } from '@/hooks/use-interview-director';

type InterviewHudProps = {
  phase: InterviewPhase;
  elapsedMs: number;
  status: DirectorStatus;
  syncedVersion: number;
  onAdvancePhase: (phase: InterviewPhase) => void;
};

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Board-sync indicator: proof the interviewer is actually seeing the diagram. */
function SyncBadge({
  status,
  syncedVersion,
}: {
  status: DirectorStatus;
  syncedVersion: number;
}) {
  if (status === 'error') {
    return (
      <span
        className="flex items-center gap-1.5 text-xs text-destructive"
        title="The interviewer could not read your latest diagram"
      >
        <TriangleAlert className="h-3.5 w-3.5" />
        Board not synced
      </span>
    );
  }

  if (status === 'syncing') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Reading board…
      </span>
    );
  }

  if (status === 'synced') {
    return (
      <span
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        title={`Interviewer has seen revision ${syncedVersion} of your diagram`}
      >
        <Check className="h-3.5 w-3.5 text-primary" />
        Board seen
      </span>
    );
  }

  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Eye className="h-3.5 w-3.5" />
      Watching board
    </span>
  );
}

export function InterviewHud({
  phase,
  elapsedMs,
  status,
  syncedVersion,
  onAdvancePhase,
}: InterviewHudProps) {
  const totalMs = INTERVIEW_DURATION_MIN * 60_000;
  const remainingMs = totalMs - elapsedMs;
  const isOvertime = remainingMs < 0;
  const currentIndex = INTERVIEW_PHASES.indexOf(phase);

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-baseline gap-2">
        <span
          className={`font-mono text-sm tabular-nums ${
            isOvertime ? 'text-destructive' : 'text-foreground'
          }`}
        >
          {formatClock(elapsedMs)}
        </span>
        <span className="text-xs text-muted-foreground">
          / {INTERVIEW_DURATION_MIN}:00
        </span>
      </div>

      <nav
        className="flex flex-wrap items-center gap-1"
        aria-label="Interview stage"
      >
        {INTERVIEW_PHASES.map((item, index) => {
          const isCurrent = item === phase;
          const isPast = index < currentIndex;
          return (
            <button
              key={item}
              type="button"
              // Stages only move forward, matching the director's clock.
              disabled={index <= currentIndex}
              onClick={() => onAdvancePhase(item)}
              aria-current={isCurrent ? 'step' : undefined}
              title={
                index <= currentIndex
                  ? PHASE_LABELS[item]
                  : `Skip ahead to ${PHASE_LABELS[item]}`
              }
              className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                isCurrent
                  ? 'bg-primary/15 font-medium text-foreground ring-1 ring-primary/40'
                  : isPast
                    ? 'text-muted-foreground/60'
                    : 'text-muted-foreground hover:bg-accent/10 hover:text-foreground'
              }`}
            >
              {PHASE_LABELS[item]}
            </button>
          );
        })}
      </nav>

      <SyncBadge status={status} syncedVersion={syncedVersion} />
    </div>
  );
}
