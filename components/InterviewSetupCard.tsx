'use client';

import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { INTERVIEW_QUESTIONS } from '@/lib/interview/prompts';
import { INTERVIEW_DURATION_MIN } from '@/lib/interview/types';

type InterviewSetupCardProps = {
  isLoading: boolean;
  error: string | null;
  questionId: string;
  onQuestionChange: (id: string) => void;
  onStart: () => void;
};

export function InterviewSetupCard({
  isLoading,
  error,
  questionId,
  onQuestionChange,
  onStart,
}: InterviewSetupCardProps) {
  const selected =
    INTERVIEW_QUESTIONS.find((question) => question.id === questionId) ??
    INTERVIEW_QUESTIONS[0];

  return (
    <div className="mx-auto flex w-[min(94vw,44rem)] flex-col rounded-2xl border border-border bg-card p-6 text-left shadow-lg md:p-8">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
        Mock System Design Interview
      </h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        A voice interviewer that watches your whiteboard. Talk through your
        design while you draw — it reads the diagram as it appears, runs the
        interview to a real framework, and probes your decisions the way an
        interviewer would.
      </p>

      <fieldset className="mt-7">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Question
        </legend>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {INTERVIEW_QUESTIONS.map((question) => {
            const isSelected = question.id === questionId;
            return (
              <button
                key={question.id}
                type="button"
                onClick={() => onQuestionChange(question.id)}
                aria-pressed={isSelected}
                className={`rounded-xl border px-4 py-3 text-left text-sm transition-colors ${
                  isSelected
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-background hover:border-primary/50 hover:bg-accent/5'
                }`}
              >
                <span className="block font-medium">{question.title}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {question.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-6 rounded-xl border border-border bg-background/60 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Format
        </p>
        <p className="mt-2 text-sm leading-6 text-foreground">
          <span className="font-medium">
            {INTERVIEW_DURATION_MIN} minutes
          </span>
          , paced to the Delivery Framework: requirements, core entities, API,
          high-level design, deep dives, then wrap-up feedback.
        </p>
      </div>

      <div className="mt-4 rounded-xl border border-border bg-background/60 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          You&apos;ll be asked
        </p>
        <p className="mt-2 text-sm leading-6 text-foreground">
          {selected.prompt}
        </p>
      </div>

      <Button
        onClick={onStart}
        disabled={isLoading}
        className="mt-6 h-11 w-full rounded-lg text-sm font-medium"
        aria-label={
          isLoading ? 'Starting interview' : 'Start the mock interview'
        }
      >
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Starting interview…
          </>
        ) : (
          'Start interview'
        )}
      </Button>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        Your microphone is used for the conversation. Nothing is recorded.
      </p>
      {error && (
        <p className="mt-3 text-center text-xs text-destructive">{error}</p>
      )}
    </div>
  );
}
