'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';

type InterviewLayoutProps = {
  questionTitle: string;
  hud: ReactNode;
  /** Per-stage latency chips. Hidden on narrow screens — the HUD wins the space. */
  pipelineMetrics: ReactNode;
  statusPanel: ReactNode;
  transcriptPanel: ReactNode;
  whiteboard: ReactNode;
  /** Floats over the bottom of the whiteboard so the canvas keeps the space. */
  controls: ReactNode;
  visualizer: ReactNode;
  onEndInterview: () => void;
};

export function InterviewLayout({
  questionTitle,
  hud,
  pipelineMetrics,
  statusPanel,
  transcriptPanel,
  whiteboard,
  controls,
  visualizer,
  onEndInterview,
}: InterviewLayoutProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col text-left">
      <header className="flex shrink-0 flex-col gap-3 border-b border-border px-4 py-3 lg:h-[68px] lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:px-6 lg:py-0">
        <div className="flex min-w-0 flex-col justify-center">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            System Design Interview
          </span>
          <span className="truncate text-sm font-semibold leading-tight text-foreground">
            {questionTitle}
          </span>
        </div>

        <div className="min-w-0 lg:flex-1">{hud}</div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden xl:block">{pipelineMetrics}</div>
          {statusPanel}
          <Button
            variant="destructive"
            size="sm"
            className="h-8 rounded-md border border-destructive bg-transparent px-3 text-xs font-medium text-destructive hover:bg-destructive/10"
            onClick={onEndInterview}
            aria-label="End the interview"
            title="End interview"
          >
            End Interview
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 w-full flex-1 flex-col gap-4 p-4 lg:flex-row lg:gap-4 lg:p-4">
        <aside className="order-2 flex h-56 min-h-0 w-full shrink-0 flex-col lg:order-1 lg:h-full lg:w-[21rem]">
          {transcriptPanel}
        </aside>

        <main className="order-1 flex min-h-0 flex-1 flex-col lg:order-2">
          <div className="min-h-0 flex-1">{whiteboard}</div>

          {/* Deliberately a row of its own rather than floating over the canvas:
              Excalidraw owns both bottom corners (zoom, help) and paints its UI
              layer above anything overlapping it. */}
          <div className="flex shrink-0 justify-center pt-3">
            <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 shadow-sm">
              {visualizer}
              {controls}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
