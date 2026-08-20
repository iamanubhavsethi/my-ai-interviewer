# 07 Gotchas

> High-impact pitfalls that regularly break session startup, transcript rendering, or lifecycle cleanup.

## Critical Runtime Pitfalls

- Using RTC-only token generation breaks RTM login and transcript/state events.
- Removing `isReady` guard can trigger StrictMode double-initialization and duplicate/missing tracks.
- Manual `client.leave()` conflicts with `useJoin` cleanup contract.
- Manual `localMicrophoneTrack.close()` conflicts with hook-owned lifecycle.

## Transcript Pitfalls

- Not remapping toolkit `uid="0"` causes user turns to render as agent turns.
- Dropping `INTERRUPTED` from message history can keep transcript panel from auto-opening on first interrupted turn.
- Skipping punctuation/timestamp normalization creates inconsistent transcript readability and issue time ordering.

## Agent Startup Pitfalls

- Missing `NEXT_PUBLIC_AGORA_APP_ID`/`NEXT_AGORA_APP_CERTIFICATE` yields hard 500s on token/invite/stop routes.
- Mismatch between `NEXT_PUBLIC_AGENT_UID` and invite route `agentUid` causes agent presence confusion.
- RTM subscription failures may only surface through SAL status or raw signaling fallback events.

## Interview / Whiteboard Pitfalls

- Injected `session.think()` text is processed as **user input** and returns on the transcript stream looking like candidate speech. Cues must carry the `[INTERVIEWER CUE` prefix and be filtered before rendering.
- Importing `@excalidraw/excalidraw/index.css` inside a `next/dynamic` client component ships it as a separate chunk that Fast Refresh can drop mid-session, silently unstyling the entire canvas. Import it in `app/layout.tsx`.
- The ConvoAI auth token for `update`/`think` is scoped to the agent's channel and UID; passing any other channel fails auth.
- `agents.update()` takes effect on the agent's *next* LLM request. Pushing context after triggering a turn means the agent answers with the previous board.
- Fingerprinting the board on coordinates makes every drag a "change" and floods the control plane. Fingerprint meaning (labels, kinds, connections, notes) only.
- Removing the silence gate on nudges makes the interviewer talk over the candidate constantly — the fastest way to make the demo feel broken.
- Letting stage transitions run backwards undoes any manual skip-ahead on the next clock tick. Stages must only move forward.
- Excalidraw arrows only carry bindings when drawn onto a shape; without geometric fallback most hand-drawn connections vanish from the agent's view.

## Frontend Lifecycle Pitfalls

- Initializing toolkit before `joinSuccess` often causes missing subscriptions.
- Tying mic track creation directly to mute state can break visualizer audio graph.
- Failing to teardown RTM client on session end leaks subscriptions and stale events.

## Docs/Process Pitfalls

- Changing `components/` or `app/api/` without syncing README/GUIDE/TEXT_STREAMING/AGENTS leads to stale operator guidance.
- Updating workflows/contracts without updating `docs/ai/L1` and L0 `Last Reviewed` breaks progressive disclosure trust.
- Base recipe contracts also require `docs/ai/RECIPE.md` updates when extension points, invariants, or stable APIs change.

## Fast Triage Checklist

1. Run `agora project doctor --deep`.
2. Verify token route still uses `buildTokenWithRtm`.
3. Check `uid="0"` remap path.
4. Check `isReady` guard and hook ownership constraints.
5. Inspect connection issues panel for RTM/SAL/agent error signals.

## Frequent Regression Patterns

- Refactoring token route and accidentally removing RTM capability.
- Simplifying transcript list logic and unintentionally dropping interrupted turns.
- Moving toolkit init into mount-only effect and reintroducing StrictMode double-init.
- Replacing `useRef` RTC client storage with recreated client object per render.

## Symptom-to-File Debug Guide

| Symptom | First Files to Inspect |
| --- | --- |
| RTM login fails | `app/api/generate-agora-token/route.ts`, `components/LandingPage.tsx` |
| Agent starts but no transcript | `components/ConversationComponent.tsx`, `lib/conversation.ts` |
| Conversation hangs on end | `components/LandingPage.tsx`, `app/api/stop-conversation/route.ts` |
| Metrics panel empty | `components/ConversationComponent.tsx`, `components/QuickstartPipelineMetrics.tsx` |
| Interviewer ignores the diagram | `app/api/interview/board/route.ts`, `lib/interview/agent-control.ts` |
| Whiteboard renders unstyled | `app/layout.tsx` (Excalidraw CSS import location) |
| Interviewer talks over the candidate | `hooks/use-interview-director.ts` (silence gate, cooldown) |
| Cue text appears in the transcript | `components/ConversationComponent.tsx`, `lib/interview/prompts.ts` |
| Connections missing from the agent's view | `lib/interview/board.ts` (binding + geometric fallback) |

## Sandbox and Local Dev Caveats

- `pnpm run dev` can fail in restricted environments due to port/process limits.
- Route contract checks are better suited for restricted CI/sandbox contexts.
- Some failures are environment-binding issues, not code regressions.

## Pre-merge Gotcha Checklist

- Confirm no manual `leave()` or `close()` lifecycle calls were introduced.
- Confirm transcript mapping still remaps sentinel local UID.
- Confirm token renewal still returns both RTC and RTM tokens.
- Confirm docs were updated when workflow/interface behavior changed.

## Incident Learning Notes

- Connection issue deduplication intentionally uses a small time window to avoid noisy cascades.
- Invite failures are intentionally non-fatal to allow UI fallback state visibility.
- Raw RTM fallback parsing exists because higher-level hooks may miss some signaling payloads in edge conditions.

## Related Deep Dives

- [conversation_lifecycle.md](L2/conversation_lifecycle.md) — Start/stop race and lifecycle ownership details.
- [transcript_pipeline.md](L2/transcript_pipeline.md) — Transcript edge cases and failure surfaces.
- [interview_whiteboard_loop.md](L2/interview_whiteboard_loop.md) — Board extraction, context push, and nudge gating.
