# 05 Workflows

> Repeatable task recipes for common quickstart changes and validation loops.

## Run Locally

1. `pnpm install`
2. `agora login`
3. `agora project use <your-project>`
4. `agora project env write .env.local`
5. `pnpm run doctor`
6. `pnpm run dev`

If start fails, run `agora project doctor --deep`.

## Change Agent Behavior

Target file: `app/api/invite-agent/route.ts`.

Typical edits:

- VAD (`turnDetection.config.*`). Note `silence_duration_ms` is deliberately long — candidates think out loud with real pauses.
- STT/LLM/TTS model/provider blocks.
- Session options (`idleTimeout`, `maxHistory`).

The system prompt and greeting are **not** edited here; both are built from
`lib/interview/prompts.ts` so the prompt used at session start and the one
pushed on every board change can never drift apart.

Validation path:

1. `pnpm run lint`
2. `pnpm run typecheck`
3. `pnpm run verify:api`
4. `pnpm run build`

## Change the Interviewer

Target file: `lib/interview/prompts.ts`.

Typical edits:

- `INTERVIEW_QUESTIONS` — add or edit a question. Every field is a per-stage reference answer, so a new question needs all of them: `functionalRequirements`, `nonFunctionalRequirements` (with real numbers — the interviewer answers clarifying questions from these), `coreEntities`, `apiSurface`, `deepDiveAreas`, `expectedComponents`.
- `baseInstructions()` — persona, the framework the interviewer runs, voice rules, mistakes to catch, and how the whiteboard may be referenced.
- `PHASE_GUIDANCE` / `PHASE_BOUNDARIES` — what each stage pushes for, and its share of the clock. Boundaries mirror the Delivery Framework's own time budget; changing one stage's `until` shifts every later stage.
- `buildNudgeInstruction()` / `buildPhaseTransitionInstruction()` — what the agent is told to say when it interjects.

Any injected instruction must keep the `[INTERVIEWER CUE` prefix, or it will
appear in the candidate's transcript as their own speech.

## Change What the Interviewer Can See

Target file: `lib/interview/board.ts`.

Typical edits:

- `KIND_PATTERNS` — how a label maps to a component kind. First match wins, so specific technologies must precede the generic words they contain.
- `serializeBoard()` — the text block the model reads.
- `CONTAINMENT_SLACK` / `NEAREST_RADIUS` — how aggressively unbound arrows are resolved to shapes.

Validation path:

1. `pnpm run verify:board`
2. Draw the case by hand in the app and confirm the HUD reports "Board seen".

## Tune When the Interviewer Interjects

Target file: `hooks/use-interview-director.ts`.

Constants worth knowing: `SILENCE_BEFORE_NUDGE_MS`, `NUDGE_COOLDOWN_MS`,
`PUSH_DEBOUNCE_MS`. Loosening the silence gate is the fastest way to make the
interviewer talk over the candidate.

## Change Token or Session Bootstrap

Token behavior:

- Edit `app/api/generate-agora-token/route.ts`.
- Preserve RTM-capable token generation.

Bootstrap behavior:

- Edit `components/LandingPage.tsx`.
- Keep invite + RTM setup parallelized before conversation mount.

## Change Transcript Rendering

1. Update transforms in `lib/conversation.ts`.
2. Update wiring in `components/ConversationComponent.tsx`.
3. Ensure `IN_PROGRESS` is separated from history, `INTERRUPTED` retained in history.
4. Re-check [transcript_pipeline.md](L2/transcript_pipeline.md) for consistency.

## Ship-Readiness Workflow

1. Run `pnpm run verify`.
2. Confirm docs alignment (`README`, guides, `AGENTS`, `docs/ai`).
3. Use conventional commit and branch naming.

## Progressive Disclosure Doc Workflow

- `generate docs`: create `docs/ai/` tree when absent.
- `update docs`: refresh after workflow/interface/security changes.
- `test docs`: execute question-based validation and write `docs/ai/test-results.md`.
- `fix docs`: close findings from `docs/ai/test-results.md` or a docs review.

## Workflow: Implement a Baseline Recipe Repo

1. Treat this repo as the official Agora Next.js quickstart baseline.
2. Do not recreate Agora ConvoAI integration from memory.
3. Follow [from_scratch_bootstrap.md](L2/from_scratch_bootstrap.md) for the implementation map and checklist.
4. Preserve the recipe invariants in `docs/ai/RECIPE.md`.
5. Run the verification commands before publishing a derivative.

## Workflow: Add a New API Route

1. Add route under `app/api/<route-name>/route.ts`.
2. Define payload types in `types/conversation.ts` if shared with client.
3. Add/update contract verification in `scripts/verify-api-contracts.ts`.
4. Run `pnpm run verify:api` and `pnpm run typecheck`.
5. Update `README.md` and `docs/ai/L1/06_interfaces.md`.

## Workflow: Modify Transcript UX

1. Update transforms in `lib/conversation.ts`.
2. Update render usage in transcript/layout components.
3. Validate edge states (`IN_PROGRESS`, `INTERRUPTED`, empty history).
4. Reconcile guidance in [transcript_pipeline.md](L2/transcript_pipeline.md).
5. Run `pnpm run lint` and `pnpm run build`.

## Workflow: Enable BYOK Provider Path

1. Uncomment relevant provider block in invite route.
2. Add env vars to `.env.local` and `env.local.example`.
3. Keep default no-key path intact for baseline quickstart behavior.
4. Document changes in README environment section.
5. Re-run `pnpm run verify` before shipping.

## Workflow: Docs Refresh After Runtime Changes

1. Update L1 files matching changed subsystem.
2. Update or add L2 deep dives if L1 explanation exceeds concise bounds.
3. Bump `Last Reviewed` in `L0_repo_card.md`.
4. Re-run docs test and append retest notes for any fixes.

## Related Deep Dives

- [conversation_lifecycle.md](L2/conversation_lifecycle.md) — Full runtime sequence for bootstrap and teardown tasks.
- [from_scratch_bootstrap.md](L2/from_scratch_bootstrap.md) — Baseline implementation checklist for recipe consumers.
- [transcript_pipeline.md](L2/transcript_pipeline.md) — Required checks when editing transcript flow.
