# L2 — Interview Whiteboard Loop

> How the AI interviewer "sees" the candidate's whiteboard, and how it decides when to speak up about it.

## The Problem

The base quickstart is a voice loop: microphone in, speech out. A system design
interview also needs a *visual* channel — the interviewer has to react to boxes
and arrows as the candidate draws them.

Agora's managed pipeline runs STT → LLM → TTS entirely in Agora's cloud, and the
LLM prompt is fixed at session start. Nothing about that loop is aware of a
canvas in the browser.

## The Mechanism

Three control-plane calls on a *running* agent make it work. Two are used here;
the third is the escape hatch.

| Call | SDK surface | Used for |
| --- | --- | --- |
| `agents.update({ llm: { system_messages }})` | `pushSystemMessages()` | Replaces the system messages prepended to every subsequent LLM request. This is the board's path into the model. |
| `agentManagement.agentThink({ text })` | `injectInstruction()` | Injects text into the live pipeline, making the agent speak unprompted. |
| Custom LLM proxy (`/api/chat/completions`) | not wired | Full control of the brain if you bring your own key. See below. |

`update` affects the agent's **next** LLM request. It does not trigger a turn.
So the ordering in `app/api/interview/board/route.ts` matters: push context
first, then optionally inject an instruction that causes a turn.

### Re-authenticating outside the starting request

`AgentSession` only exists inside the request that started the agent. Later
requests can't hold a reference to it, so `lib/interview/agent-control.ts`
rebuilds what the SDK does internally:

```ts
const token = generateConvoAIToken({ appId, appCertificate, channelName, uid });
await client.agents.update(req, { headers: { Authorization: `agora token=${token}` } });
```

The token is scoped to the **channel and agent UID**. Passing a different
channel than the one the agent joined fails auth.

## Board → Text, Not Board → Image

The candidate draws in Excalidraw, which is a freeform element list with no
semantics. `lib/interview/board.ts` reconstructs a component/connection graph
and serializes it as text:

```text
WHITEBOARD (v14):
Components (4):
- Mobile App [client]
- API Gateway [gateway]
- URL Service [service]
- Redis [cache]
Connections (3):
- Mobile App --HTTPS--> API Gateway
- API Gateway --> URL Service
- URL Service --read-through--> Redis
Not connected to anything: Analytics Worker
Text notes (1):
- "100M writes/day, r:w = 100:1"
```

Text rather than a screenshot because it is roughly 200 tokens instead of an
image, adds no vision-model latency to a real-time voice loop, and is precise —
the model never has to guess whether a box says "Redis" or "Redshift".

The cost is that **freehand strokes are invisible**. They are counted and
reported so the interviewer can ask the candidate to explain that region rather
than silently ignoring it.

### Reconstructing connections

Excalidraw records `startBinding` / `endBinding` only when the arrow was
started or ended while hovering a shape. An arrow drawn freehand between two
boxes carries no bindings at all, which would lose most of the diagram.

`extractSceneGraph` therefore falls back to geometry, in order:

1. Explicit binding, if the bound element still exists.
2. Containment — the endpoint sits inside a shape's box, plus 16px of slack.
3. Nearest shape within 90px, measured to the bounding box rather than the
   centre, so a large box whose centre is far away can still win.

Beyond that radius the endpoint stays `null` and serializes as `(nothing)`.
That is deliberate: a dangling arrow is real signal for an interviewer, and a
wrong guess is worse than an admitted gap.

## When the Interviewer Speaks Up

`hooks/use-interview-director.ts` owns the decision. A proactive interjection
fires only when **all** of these hold:

- the diff is substantive (a labelled box, a rename, a connection, or a note —
  not a drag),
- nobody has spoken for 14s, so the interjection lands in a gap,
- the agent is not already speaking or thinking,
- 60s have passed since the last interjection,
- the interview is past the `intro` stage.

Without the silence gate the interviewer talks over the candidate constantly,
which is the single fastest way to make the demo feel broken.

## Change Detection

Two debounces stack, and both matter:

| Stage | Delay | Why |
| --- | --- | --- |
| `InterviewWhiteboard` extraction | 600ms | Excalidraw fires `onChange` on every pointer move. |
| `useInterviewDirector` push | 900ms | Lets a burst of edits settle into one control-plane call. |

Changes are keyed on `boardFingerprint()`, which hashes labels, kinds,
connections, and notes — but **not** coordinates. Dragging a box around does not
count as a design change and does not burn a call.

The server additionally throttles routine pushes to one per 1.2s per agent.
Nudges and stage transitions bypass that throttle since they are the entire
point of the call. When a routine push *is* throttled, the client retries once —
nothing else would re-trigger it, because the board hasn't changed again.

## Stage Pacing

Stages follow the [Hello Interview Delivery
Framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery):
Requirements → Core Entities → API → High-Level Design → Deep Dives, bracketed
by `intro` and `wrapup`.

Two deviations from the framework's literal step list, both deliberate:

- **Scale is not a stage.** The framework folds bottlenecks and non-functional
  hardening into Deep Dives rather than treating them separately.
- **Data Flow is not a stage.** The framework marks it optional and only useful
  for data-processing systems, so it lives as guidance inside `highlevel` rather
  than being forced onto every question.

`phaseForElapsed()` maps elapsed time to a stage as a fraction of the interview.
Length is fixed at `INTERVIEW_DURATION_MIN` (45), because the framework's own
budget — Requirements 5min, Core Entities 2min, API 5min, HLD 10-15min, Deep
Dives 10min — is written for a 35-45 minute interview. Shorter runs compress the
deep dives until the most valuable part of the interview effectively disappears.

Stages only ever move **forward** — otherwise manually skipping ahead would be
undone a second later when the clock recomputes the stage implied by elapsed
time alone.

Each question in the bank carries reference answers per stage
(`functionalRequirements`, `nonFunctionalRequirements`, `coreEntities`,
`apiSurface`, `deepDiveAreas`, `expectedComponents`). These are injected as the
interviewer's private judgement aid — the prompt is explicit that they must not
be read out, volunteered, or walked as a checklist, and that a different sound
answer from the candidate wins over the reference.

Crossing into a new stage pushes context immediately and injects a transition
cue. Leaving `intro` is the exception: it fires seconds after the agent starts
its greeting, and a cue there would talk over the problem statement.

## Injected Cues Come Back as User Speech

The engine processes `agentThink` text as **user input**. It returns on the RTM
transcript stream indistinguishable from something the candidate said.

Every injected instruction is therefore prefixed with `[INTERVIEWER CUE`, and
`ConversationComponent` filters those turns out of the transcript before
rendering. Without the filter, the interviewer's private stage directions appear
in the transcript attributed to the candidate.

## Swapping in Your Own Model

The managed path needs no vendor keys, but runs on `gpt-4o-mini`. For a sharper
interviewer, point the agent's LLM at the repo's own proxy:

1. Set `NEXT_LLM_API_KEY` and `NEXT_LLM_URL`.
2. In `app/api/invite-agent/route.ts`, give `OpenAI` a `url` pointing at
   `/api/chat/completions`, with the channel in the query string so the proxy
   knows which session it is serving.
3. In `app/api/chat/completions/route.ts`, inject the board on each request
   instead of pushing it ahead of time.

That removes the `update` round trip and the staleness window entirely, at the
cost of requiring a key and one extra network hop in the voice loop.

## Related

- [invite_agent_config.md](invite_agent_config.md) — Session start config and the interviewer persona.
- [transcript_pipeline.md](transcript_pipeline.md) — How transcript turns reach the UI.
- [conversation_lifecycle.md](conversation_lifecycle.md) — Start/stop sequencing.
