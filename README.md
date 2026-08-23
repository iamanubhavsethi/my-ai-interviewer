# AI Mock System Design Interviewer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](https://nodejs.org/)

A voice AI interviewer that **watches your whiteboard**. Pick a system design question, talk through your design out loud while you draw it, and the interviewer reacts to the diagram as it appears — probing unlabeled boxes, asking about components you left unconnected, and pushing on tradeoffs like a real interviewer.

Built on the [Agora Conversational AI Next.js quickstart](https://github.com/AgoraIO-Conversational-AI/agent-quickstart-nextjs): browser RTC/RTM, a managed STT → LLM → TTS agent, live transcript, and per-stage latency via `AGENT_METRICS`.

**No vendor API keys required.** The whiteboard reaches the model through Agora's own control plane, so the app runs on the same two Agora credentials as the base quickstart.

## How the AI Sees Your Whiteboard

The voice pipeline runs entirely in Agora's cloud and knows nothing about a canvas in your browser. Two control-plane calls on the *running* agent bridge that gap:

| Call | What it does |
| --- | --- |
| `agents.update({ llm: { system_messages }})` | Rewrites the system prompt the agent sees on its next reply. This is how the board gets in. |
| `agentManagement.agentThink({ text })` | Injects an instruction into the live pipeline, making the agent speak unprompted. |

Excalidraw is a freeform canvas with no semantics, so [`lib/interview/board.ts`](lib/interview/board.ts) reconstructs a component/connection graph and serializes it as text:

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

CHANGED SINCE YOUR LAST TURN:
+ added "Redis" [cache]
+ connected URL Service --> Redis
```

Text rather than a screenshot: ~200 tokens instead of an image, no vision-model latency in a real-time voice loop, and the model never has to guess whether a box says "Redis" or "Redshift". The tradeoff is that freehand strokes are unreadable — they're counted and reported so the interviewer can ask you to explain that part instead of silently ignoring it.

The `CHANGED SINCE YOUR LAST TURN` block is what makes it feel alive. When you've been drawing in silence, the interviewer interjects about what just appeared.

Full mechanism: [docs/ai/L1/L2/interview_whiteboard_loop.md](docs/ai/L1/L2/interview_whiteboard_loop.md).

## Prerequisites

- [Node.js 22+](https://nodejs.org/en/download/)
- [pnpm](https://pnpm.io/installation)
- [Agora CLI](https://github.com/AgoraIO-Community/cli)

## Run It

Getting started is quick and easy: install the CLI _(skip if you already have it)_ , scaffold the Next.js quickstart using the Agora CLI, install dependencies, and run.

1. **Install the Agora CLI and sign in**
   _(skip if `agora` is already on your PATH)_:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/AgoraIO/cli/main/install.sh | sh -s -- --add-to-path
   agora login
   ```

2. **Scaffold and run**
   `agora init` clones the starter, binds an Agora project, and writes `.env.local`. (replace `my-nextjs-demo` with your own project name):

   ```bash
   agora init my-nextjs-demo --template nextjs
   cd my-nextjs-demo
   pnpm install
   pnpm dev
   ```

3. Open [http://localhost:3000](http://localhost:3000), pick a question, then click **Start interview**.

If the agent does not join or transcripts do not appear, run **`agora project doctor --deep`** to check credentials, feature enablement, network reachability, and local env binding.

### Working from a clone of this repository

Use this path if you already cloned **this** repo (for example to contribute or fork):

```bash
git clone https://github.com/AgoraIO-Conversational-AI/agent-quickstart-nextjs.git
cd agent-quickstart-nextjs
agora login
agora project use <your-project>
pnpm install
agora project env write .env.local
agora project doctor --deep
pnpm dev
```

### Deploy to Vercel

Deploy this repository as a single Next.js app. (The upstream quickstart's
one-click deploy button was removed — it clones the base quickstart, not this
interviewer.)

To populate Vercel env vars from your bound Agora project:

```bash
agora project use <your-project>
agora project env write .env.local
rg "^(NEXT_PUBLIC_AGORA_APP_ID|NEXT_AGORA_APP_CERTIFICATE)=" .env.local
```

Copy those two values into Vercel Project Settings -> Environment Variables.

### Environment variables

Defined in [`env.local.example`](env.local.example).

| Variable                     | Required | Default  | Notes                                                                                          |
| ---------------------------- | :------: | :------: | ---------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_AGORA_APP_ID`   |    ✅    |    —     | Agora Console → Project → App ID.                                                              |
| `NEXT_AGORA_APP_CERTIFICATE` |    ✅    |    —     | Agora Console → Project → App Certificate. **Server-side only.**                               |
| `NEXT_PUBLIC_AGENT_UID`      |          | `123456` | Must match the `agentUid` in [`app/api/invite-agent/route.ts`](app/api/invite-agent/route.ts). |

The agent configuration in [`app/api/invite-agent/route.ts`](app/api/invite-agent/route.ts) uses Agora-managed STT, LLM, and TTS, so no extra vendor API keys are required.

The interviewer's persona, greeting, question bank, and stage pacing all come from [`lib/interview/prompts.ts`](lib/interview/prompts.ts) — there is no environment override for them.

> **Default vs BYOK** — this runs on Agora-managed inference (`gpt-4o-mini`) for a zero-key install. Switch to BYOK below when you want a stronger model driving the interview.

## Commands

```bash
# Dev
pnpm dev                # start the Next.js dev server

# Quality
pnpm run lint           # eslint
pnpm run typecheck      # tsc --noEmit
pnpm run doctor         # local prereqs + env binding

# CI / pre-ship
pnpm run verify:api     # API contract checks
pnpm run verify:board   # whiteboard → scene graph extraction checks
pnpm run build          # production build
pnpm run verify         # doctor + lint + typecheck + verify:api + verify:board + build
```

Run `pnpm run verify` before shipping changes — it covers local prerequisites, lint, type safety, the API route contracts, the board extraction contract, and the production build.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./system-architecture-dark.svg">
  <img src="./system-architecture.svg" alt="System architecture">
</picture>

The browser fetches a combined RTC + RTM token (`buildTokenWithRtm`) from this app, joins the channel using a single RTC client, and uses RTM as the data channel for transcript, agent state, metrics, and error events. The Conversational AI Engine joins the same channel as the configured `NEXT_PUBLIC_AGENT_UID` and runs the STT → LLM → TTS pipeline in Agora Cloud.

The diagram above covers the base voice loop. The interview layer adds a second, non-audio path into the same agent:

```text
Excalidraw onChange
  → extractSceneGraph()    component/connection graph
  → boardFingerprint()     ignores position, so dragging isn't a change
  → useInterviewDirector   debounce, diff, decide whether to interject
  → POST /api/interview/board
       → agents.update({ llm: { system_messages }})   always
       → agentManagement.agentThink()                 only when interjecting
```

`update` takes effect on the agent's *next* reply and doesn't trigger one, so context is always pushed before anything that starts a turn.

## What You Get

- six classic questions: Bitly, Facebook News Feed, WhatsApp, API Rate Limiter, YouTube, Uber
- an Excalidraw whiteboard the interviewer can actually read
- a fixed 45-minute interview following the Hello Interview Delivery Framework — requirements → core entities → API → high-level design → deep dives → wrap-up feedback
- proactive interjections when you draw in silence, gated so the interviewer doesn't talk over you
- a **Board seen** indicator so you can tell the interviewer is keeping up
- RTC audio plus RTM transcript and state events, with per-stage latency from `AGENT_METRICS`
- Agora-managed STT, LLM, and TTS — no vendor keys

## How It Works

1. The browser requests an RTC + RTM token from `/api/generate-agora-token`.
2. `/api/invite-agent` starts an agent whose prompt and greeting are built from the chosen question.
3. The browser joins the channel and publishes mic audio.
4. As you draw, the whiteboard is reduced to a component graph and pushed to `/api/interview/board`, which rewrites the agent's system prompt. If you've been quiet, it also asks the agent to comment.
5. Stage transitions push immediately, so the interviewer moves the session along on its own.
6. On end, the client calls `/api/stop-conversation`, logs out RTM, and unmounts the call view so Agora React hooks clean up RTC publish/join and the local microphone track.

### Interview stages

The interviewer runs the [Hello Interview Delivery Framework](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery) and is responsible for keeping you on it. Interview length is fixed at **45 minutes** — the framework's step budget is written for a 35–45 minute interview, and shorter runs compress the deep dives until the most valuable part of the interview disappears. Change `INTERVIEW_DURATION_MIN` in `lib/interview/types.ts` if you disagree.

| Stage | Share of the clock | What the interviewer pushes for |
| --- | --- | --- |
| Intro | first 4% | States the problem, lets you get oriented. |
| Requirements | to 20% | Functional requirements as "users should be able to…", then non-functional ones **with numbers** — "under 200ms at p99", not "low latency". Answers your clarifying questions concretely and stays consistent with those numbers all session. |
| Core Entities | to 27% | The three to five nouns the system revolves around. Quick and verbal — not a schema. |
| API Design | to 42% | The interface, *before* any architecture. Protocol choice, endpoint per functional requirement, and whether you're taking user identity from the auth token rather than the request body. |
| High-Level Design | to 72% | Boxes and arrows that satisfy that API, built endpoint by endpoint. Probes unlabeled boxes and orphaned components, and pushes back when you layer on complexity too early. |
| Deep Dives | to 93% | Hardening against the non-functional requirements you agreed to: bottlenecks at 10×, hot keys, failure modes, cache invalidation, consistency tradeoffs. |
| Wrap-Up | remainder | What you'd improve, then two strengths and two areas to work on. |

You can skip ahead a stage from the header. Stages only move forward.

Each question carries reference answers — functional and non-functional requirements, core entities, a sample API, and deep-dive territory — that the interviewer uses to answer your clarifying questions and judge coverage. It never reads them out or walks them as a checklist, and it accepts a different sound answer over its own.

It also watches for the framework's named failure modes: sprawling requirement lists, capacity math that feeds no decision, designing architecture before the API exists, premature caches and shards, and waiting to be told what's wrong instead of finding it.

## Optional BYOK

This runs on Agora-managed inference by default. To bring your own keys, uncomment the matching blocks in [`app/api/invite-agent/route.ts`](app/api/invite-agent/route.ts) and add the corresponding env vars. Swapping in a stronger LLM is the single biggest quality upgrade for the interviewer.

```bash
# Deepgram STT
NEXT_DEEPGRAM_API_KEY=...

# OpenAI-compatible LLM
NEXT_LLM_URL=https://api.openai.com/v1/chat/completions
NEXT_LLM_API_KEY=...

# ElevenLabs TTS
NEXT_ELEVENLABS_API_KEY=...
NEXT_ELEVENLABS_VOICE_ID=...
```

## Repo Map

**Interview layer**

- `lib/interview/board.ts` — Excalidraw elements → component graph → prompt text; fingerprint and diff
- `lib/interview/prompts.ts` — interviewer persona, question bank, stage pacing, system-message builder
- `lib/interview/agent-control.ts` — server-only control plane for a running agent (`update`, `think`)
- `app/api/interview/board/route.ts` — pushes the board into the agent, optionally makes it interject
- `hooks/use-interview-director.ts` — interview clock, stage transitions, push debounce, nudge gating
- `components/InterviewWhiteboard.tsx` — Excalidraw host and scene-graph extraction
- `components/InterviewLayout.tsx` / `InterviewHud.tsx` / `InterviewSetupCard.tsx` — in-call shell, clock and stage pills, setup screen
- `scripts/verify-board-extraction.ts` — pins the board reconstruction, including unbound-arrow inference

**Base quickstart**

- `app/api/generate-agora-token/route.ts` — issues RTC + RTM tokens
- `app/api/invite-agent/route.ts` — starts the agent session and configures the pipeline
- `app/api/stop-conversation/route.ts` — stops the agent session
- `components/LandingPage.tsx` — entry point: token fetch, RTM login, session lifecycle
- `components/ConversationComponent.tsx` — RTC client, transcript state, `AGENT_METRICS`, whiteboard wiring
- `components/QuickstartTranscriptPanel.tsx` — live transcript rail
- `components/QuickstartPipelineMetrics.tsx` — per-stage latency chips in the header
- `lib/conversation.ts` — transcript normalization and visualizer state mapping
- `AGENTS.md` — primary agent-facing guide

## Troubleshooting

- **Agent does not join or transcripts are missing:** run `agora project doctor --deep`.
- **`pnpm run doctor` fails:** run `agora project env write .env.local`, then retry.
- **Manual clone / env values:** `agora project use <your-project>` then `agora project env write .env.local`.
- **RTM login fails:** keep [`app/api/generate-agora-token/route.ts`](app/api/generate-agora-token/route.ts) on `RtcTokenBuilder.buildTokenWithRtm` — RTC-only tokens will not satisfy `rtm.login`.
- **Transcript speakers inverted:** check the `uid === "0"` remap in [`components/ConversationComponent.tsx`](components/ConversationComponent.tsx).
- **Agent never appears in channel:** ensure `NEXT_PUBLIC_AGENT_UID` matches the value used in [`app/api/invite-agent/route.ts`](app/api/invite-agent/route.ts).
- **Interviewer ignores your diagram:** watch the header badge. "Board seen" means the push landed; "Board not synced" means `/api/interview/board` failed — check the server log for `[interview]`.
- **Whiteboard renders unstyled:** Excalidraw's CSS must be imported in [`app/layout.tsx`](app/layout.tsx). Importing it inside the dynamically-loaded whiteboard component ships it as a chunk that Fast Refresh can drop mid-session.
- **Interviewer talks over you:** loosen nothing — tighten. `SILENCE_BEFORE_NUDGE_MS` and `NUDGE_COOLDOWN_MS` in [`hooks/use-interview-director.ts`](hooks/use-interview-director.ts) gate interjections; `silence_duration_ms` in the invite route controls how long a pause must be before the agent replies at all.
- **Connections missing from the interviewer's view:** Excalidraw only binds an arrow when it's drawn onto a shape. Unbound arrows are resolved geometrically — see `CONTAINMENT_SLACK` and `NEAREST_RADIUS` in [`lib/interview/board.ts`](lib/interview/board.ts).

## More Docs

- [docs/ai/L0_repo_card.md](./docs/ai/L0_repo_card.md)
- [docs/ai/RECIPE.md](./docs/ai/RECIPE.md)
- [AGENTS.md](./AGENTS.md)

## Contributing

Pull requests welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup and conventions.

## Security

Please do **not** open public issues for security reports. Email security@agora.io with details and reproduction steps.

## License

Released under the [MIT License](./LICENSE).
