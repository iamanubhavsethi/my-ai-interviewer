# 06 Interfaces

> Contracts at repo boundaries: API routes, env vars, runtime events, and shared TypeScript payloads.

## HTTP Route Contracts

### `GET /api/generate-agora-token`

Query params:

- `uid` optional; invalid/zero resolves to random RTM-safe UID.
- `channel` optional; defaults to generated `ai-conversation-<ts>-<rand>`.

Success response:

```json
{ "token": "...", "uid": "1234", "channel": "ai-conversation-..." }
```

Failure response: `{ "error": string, "details"?: string }` with `500`.

### `POST /api/invite-agent`

Body (`ClientStartRequest`):

```json
{
  "requester_id": "1234",
  "channel_name": "ai-conversation-...",
  "question_id": "url-shortener",
  "duration_min": 30
}
```

`question_id` and `duration_min` are optional; unknown ids fall back to the
first question in the bank, and a missing/invalid duration falls back to 30.
Both drive the interviewer's persona, greeting, and stage pacing, so the client
must send the *same* values to `/api/interview/board`.

Success (`AgentResponse`):

```json
{ "agent_id": "...", "create_ts": 1710000000, "state": "RUNNING" }
```

Validation failures return `400`; server failures return `500`.

### `POST /api/interview/board`

Pushes the candidate's whiteboard into a running agent. Body
(`BoardPushRequest`):

```json
{
  "agent_id": "...",
  "channel_name": "ai-conversation-...",
  "question_id": "url-shortener",
  "phase": "highlevel",
  "elapsed_ms": 480000,
  "duration_min": 30,
  "board": { "nodes": [], "edges": [], "notes": [], "sketchStrokes": 0, "version": 4, "capturedAt": 0 },
  "diff": null,
  "nudge": false,
  "phase_changed_to": null
}
```

Success (`BoardPushResponse`): `{ "ok": true, "pushed": true, "nudged": false }`.

- `pushed: false` with `ok: true` means the per-agent throttle skipped this call; the client retries.
- `ok: false` with `error: "agent-gone"` means the agent has stopped (HTTP 200, not an error).
- `agent_id` / `channel_name` missing returns `400`; control-plane failure returns `500`.

`nudge` and `phase_changed_to` bypass the throttle. Only one instruction is
injected per call — `phase_changed_to` takes precedence over `nudge`.

### `POST /api/stop-conversation`

Body (`StopConversationRequest`): `{ "agent_id": "..." }`.

Responses:

- `{ "success": true }`
- `{ "success": true, "state": "already-stopping" }` for idempotent stop state
- `{ "error": string }` on failure

### `POST /api/chat/completions`

Optional SSE proxy path (not default runtime path). Requires `NEXT_LLM_API_KEY` and `NEXT_LLM_URL` when used.

## Event/Data Interfaces

- RTM transcript/state/metrics/errors consumed through `AgoraVoiceAI` event emitter.
- Raw RTM `message` event parsed as fallback for `message.error` and `message.sal_status` payloads.
- `AGENT_METRICS` payloads displayed by `QuickstartPipelineMetrics`.

## Environment Contract

Required:

- `NEXT_PUBLIC_AGORA_APP_ID`
- `NEXT_AGORA_APP_CERTIFICATE`

Optional and behavior-affecting:

- `NEXT_PUBLIC_AGENT_UID`
- BYOK provider variables

The greeting is derived from the selected interview question, so there is no
greeting environment override.

## Test Coverage for Interfaces

- `scripts/verify-api-contracts.ts` asserts token generation, input validation, env failures, and SSE framing cases.
- `scripts/verify-board-extraction.ts` asserts the whiteboard → scene graph contract that `/api/interview/board` serializes.

## Shared Client-Side Interfaces

From `types/conversation.ts` (high-use):

- `AgoraTokenData`: token bootstrap payload consumed by `LandingPage`.
- `AgoraRenewalTokens`: renewal callback result (`rtcToken`, `rtmToken`).
- `ConversationComponentProps`: runtime dependencies for in-call component, including `questionId` and `durationMin`.

From `lib/interview/types.ts`:

- `BoardSnapshot` / `BoardDiff`: the semantic view of the whiteboard and what changed.
- `InterviewPhase`: `intro | requirements | entities | api | highlevel | deepdive | wrapup` — the Hello Interview Delivery Framework steps, bracketed by intro/wrap-up.
- `InterviewQuestion`: question bank entry (prompt plus per-stage reference answers).
- `BoardPushRequest` / `BoardPushResponse`: `/api/interview/board` contract.

## Interface Invariants

- Token payload must always include `token`, `uid`, `channel`.
- Invite route requires both `requester_id` and `channel_name`.
- Stop route requires `agent_id`; missing should never be tolerated silently.
- Token route should always return UID as string for downstream compatibility.

## Event Interface Notes

- Metrics stream entries are append-only in component state, capped to recent window.
- Connection issue records carry `source`, `agentUserId`, code/message, timestamp.
- SAL and signaling fallback payloads are parsed defensively because message schema can vary.

## Backward Compatibility Guidance

- If route response shape changes, update both client consumers and contract tests in same change.
- If adding fields, keep existing fields stable to avoid quickstart consumer breakage.
- Reflect interface changes in README and L1 docs to keep sample copyable.

## Related Deep Dives

- [conversation_lifecycle.md](L2/conversation_lifecycle.md) — How route contracts are used in sequence.
- [transcript_pipeline.md](L2/transcript_pipeline.md) — Event-level contract mapping.
