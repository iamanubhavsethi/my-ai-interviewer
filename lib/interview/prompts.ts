/**
 * Interviewer persona, question bank, and the system-message builder.
 *
 * These messages are pushed into the running agent via
 * `session.update({ llm: { system_messages } })` on every meaningful whiteboard
 * change, so the model re-reads the board before each reply. Everything here is
 * written for *voice*: short turns, no lists, no markdown read aloud.
 */

import { serializeBoard, serializeDiff } from './board';
import type {
  BoardDiff,
  BoardSnapshot,
  InterviewPhase,
  InterviewQuestion,
} from './types';

export const INTERVIEWER_NAME = 'Alex';

/**
 * Marker prefixing every instruction injected via `session.think()`.
 *
 * The engine processes injected text as *user input*, so it comes back down the
 * RTM transcript stream looking exactly like something the candidate said. The
 * client filters on this prefix to keep cues out of the visible transcript.
 */
export const INTERVIEWER_CUE_PREFIX = '[INTERVIEWER CUE';

/** True when a transcript turn is an injected cue rather than real speech. */
export function isInterviewerCue(text: unknown): boolean {
  return (
    typeof text === 'string' &&
    text.trimStart().startsWith(INTERVIEWER_CUE_PREFIX)
  );
}

export const INTERVIEW_QUESTIONS: InterviewQuestion[] = [
  {
    id: 'url-shortener',
    title: 'Bitly',
    subtitle: 'URL shortener',
    prompt:
      'Design a URL shortening service like Bitly. Users paste a long URL and get back a short link that redirects to it.',
    functionalRequirements: [
      'users can submit a long URL and get a short one back',
      'visiting a short URL redirects to the original',
      'users can optionally pick a custom alias and an expiry',
    ],
    nonFunctionalRequirements: [
      'read-heavy: roughly 100:1 reads to writes',
      '~100M new links per day, ~10B redirects per day',
      'redirect latency under 200ms at p99',
      'availability over strong consistency — a slightly stale redirect is fine',
      'short codes must be unique and not guessable in sequence',
    ],
    coreEntities: ['User', 'Link (shortCode → longUrl)', 'ClickEvent'],
    apiSurface: [
      'POST /urls  {longUrl, customAlias?, expiresAt?} -> {shortUrl}',
      'GET /{shortCode} -> 302 redirect',
      'GET /urls/{shortCode}/analytics -> click stats',
    ],
    deepDiveAreas: [
      'key generation: counter + base62 vs hash vs pre-generated key pool, and collision handling',
      'caching the hot tail of redirects and what the hit rate needs to be',
      'the redirect latency budget end to end',
      'click analytics without slowing the redirect path',
      'database choice and how the link table is partitioned',
    ],
    expectedComponents: [
      'client',
      'load balancer or API gateway',
      'shortening service',
      'redirect service',
      'key/ID generator',
      'database',
      'cache',
    ],
  },
  {
    id: 'news-feed',
    title: 'Facebook News Feed',
    subtitle: 'ranked social feed',
    prompt:
      'Design the news feed for a social network. Users follow other users and see a ranked, continuously updating feed of their posts.',
    functionalRequirements: [
      'users can create posts',
      'users can follow other users',
      'users can view a feed of posts from people they follow',
    ],
    nonFunctionalRequirements: [
      '500M daily active users, average 200 follows each',
      'feed load under 500ms at p99',
      'posts should appear in followers’ feeds within seconds',
      'availability over consistency — a briefly stale feed is acceptable',
      'read-heavy: feed reads vastly outnumber posts',
    ],
    coreEntities: ['User', 'Post', 'Follow', 'FeedItem'],
    apiSurface: [
      'POST /posts {content} -> {postId}',
      'GET /feed?cursor= -> {items[], nextCursor}',
      'POST /users/{id}/follow',
    ],
    deepDiveAreas: [
      'fan-out on write versus fan-out on read, and where the crossover is',
      'the celebrity problem — hot keys when one user has 100M followers',
      'feed ranking and how freshness interacts with precomputation',
      'cursor-based pagination on a feed that changes under the reader',
      'what is cached, where, and how it is invalidated',
    ],
    expectedComponents: [
      'client',
      'API gateway',
      'post service',
      'fan-out worker',
      'queue',
      'feed cache',
      'database',
    ],
  },
  {
    id: 'chat-app',
    title: 'WhatsApp',
    subtitle: 'real-time messaging',
    prompt:
      'Design a real-time messaging system like WhatsApp. It needs one-to-one chat, group chat, delivery receipts, and offline delivery.',
    functionalRequirements: [
      'users can send and receive messages in real time',
      'group chats up to a few hundred members',
      'delivery and read receipts',
      'messages sent while a recipient is offline are delivered later',
    ],
    nonFunctionalRequirements: [
      '100M daily active users, tens of billions of messages per day',
      'message delivery under 500ms when both parties are online',
      'messages must never be lost — durability over latency',
      'ordering must be consistent within a conversation',
      'the system should tolerate a client reconnecting on a different server',
    ],
    coreEntities: ['User', 'Conversation', 'Message', 'Membership', 'Device'],
    apiSurface: [
      'WebSocket /connect  (auth via token)',
      'send: {conversationId, clientMessageId, body}',
      'GET /conversations/{id}/messages?before= -> history page',
      'POST /conversations {memberIds[]} -> {conversationId}',
    ],
    deepDiveAreas: [
      'persistent connections: which server holds a user, and how a message finds it',
      'ordering and idempotency — why clientMessageId matters on retry',
      'offline queueing and handoff to push notifications',
      'group fan-out and whether to write once or per recipient',
      'storage model and partitioning for message history',
    ],
    expectedComponents: [
      'client',
      'connection/websocket gateway',
      'chat service',
      'message queue',
      'message store',
      'presence service',
      'push notification service',
    ],
  },
  {
    id: 'rate-limiter',
    title: 'API Rate Limiter',
    subtitle: 'distributed request throttling',
    prompt:
      'Design a distributed rate limiter that a fleet of API servers can share to cap each customer at a configured requests-per-second.',
    functionalRequirements: [
      'cap each customer at a configured requests-per-second',
      'limits are configurable per customer and per endpoint',
      'rejected requests get a clear response and a retry hint',
    ],
    nonFunctionalRequirements: [
      '1000 API servers, 1M requests per second in aggregate',
      'the limiter must add under 10ms to a request at p99',
      'availability over accuracy — never take down the API to enforce a limit',
      'small overcounting under race conditions is acceptable',
    ],
    coreEntities: ['Customer', 'LimitPolicy', 'Counter (key → window state)'],
    apiSurface: [
      'internal: allow(customerId, endpoint) -> {allowed, retryAfter}',
      'PUT /policies/{customerId} {rps, burst}',
      'client-facing: 429 with Retry-After header',
    ],
    deepDiveAreas: [
      'algorithm choice: token bucket vs sliding window log vs sliding window counter, and the memory cost of each',
      'shared counter state and the read-modify-write race across 1000 servers',
      'accuracy versus latency — local batching and its drift',
      'fail-open versus fail-closed when the counter store is unavailable',
      'hot keys when one customer dominates traffic',
    ],
    expectedComponents: [
      'client',
      'API servers',
      'rate limiter middleware',
      'shared counter store',
      'config store',
    ],
  },
  {
    id: 'video-streaming',
    title: 'YouTube',
    subtitle: 'video upload and streaming',
    prompt:
      'Design a video streaming platform like YouTube. Creators upload video, viewers stream it worldwide at varying network quality.',
    functionalRequirements: [
      'creators can upload a video',
      'viewers can stream a video, adapting to their bandwidth',
      'viewers can search and browse video metadata',
    ],
    nonFunctionalRequirements: [
      '500 hours of video uploaded per minute; 1B viewing hours per day',
      'playback should start within 2 seconds',
      'uploads must be durable — never lose a creator’s source file',
      'availability over consistency for view counts',
      'global audience, so latency must not depend on origin distance',
    ],
    coreEntities: ['User', 'Video', 'VideoMetadata', 'Rendition/Segment', 'ViewEvent'],
    apiSurface: [
      'POST /videos -> {videoId, uploadUrl}  (presigned, direct to storage)',
      'GET /videos/{id} -> metadata + manifest URL',
      'GET /manifest/{id}.m3u8 -> adaptive bitrate manifest',
    ],
    deepDiveAreas: [
      'the upload and transcoding pipeline, and why it must be asynchronous',
      'chunking and adaptive bitrate — what the manifest actually contains',
      'CDN strategy, cache warming, and the long tail of unpopular videos',
      'splitting metadata from blob storage and why',
      'counting views at scale without hammering a single row',
    ],
    expectedComponents: [
      'client',
      'upload service',
      'transcoding workers',
      'queue',
      'object storage',
      'CDN',
      'metadata database',
    ],
  },
  {
    id: 'ride-hailing',
    title: 'Uber',
    subtitle: 'real-time ride dispatch',
    prompt:
      'Design the dispatch system for a ride-hailing app like Uber. Riders request trips and the system matches them to nearby drivers in real time.',
    functionalRequirements: [
      'riders can request a ride from a pickup location',
      'the system matches a request to a nearby available driver',
      'both parties track the trip in real time until it completes',
    ],
    nonFunctionalRequirements: [
      '5M active drivers reporting location every 4 seconds',
      'a match should be found within 5 seconds',
      'a driver must never be matched to two riders — strong consistency on assignment',
      'the system is partitioned by city/region',
      'location writes vastly outnumber reads',
    ],
    coreEntities: ['Rider', 'Driver', 'DriverLocation', 'RideRequest', 'Trip'],
    apiSurface: [
      'POST /rides {pickup, dropoff} -> {rideId, status}',
      'POST /drivers/{id}/location {lat, lng}  (high frequency)',
      'GET /rides/{id} -> trip state  (or a stream)',
    ],
    deepDiveAreas: [
      'geospatial indexing — geohash vs quadtree vs S2, and the query pattern each supports',
      'absorbing 5M location writes every 4 seconds without melting the database',
      'preventing double-booking: locking, leases, or a single-writer partition',
      'the trip state machine and which transitions need strong consistency',
      'regional partitioning and what happens at city boundaries',
    ],
    expectedComponents: [
      'rider client',
      'driver client',
      'location service',
      'geo index',
      'matching service',
      'trip service',
      'database',
    ],
  },
];

export function findQuestion(id: string): InterviewQuestion {
  return (
    INTERVIEW_QUESTIONS.find((question) => question.id === id) ??
    INTERVIEW_QUESTIONS[0]
  );
}

/**
 * Stage boundaries as a fraction of total interview length, so the same script
 * works for a 15-minute run and a 45-minute full loop.
 *
 * Proportions follow the Delivery Framework's own budget for a ~35-45 minute
 * interview: Requirements 5min, Core Entities 2min, API 5min, High Level Design
 * 10-15min, Deep Dives 10min. On a 30-minute session that lands at roughly
 * 1.2 / 4.8 / 2.1 / 4.5 / 9 / 6.3 / 2.1 minutes per stage.
 */
const PHASE_BOUNDARIES: { phase: InterviewPhase; until: number }[] = [
  { phase: 'intro', until: 0.04 },
  { phase: 'requirements', until: 0.2 },
  { phase: 'entities', until: 0.27 },
  { phase: 'api', until: 0.42 },
  { phase: 'highlevel', until: 0.72 },
  { phase: 'deepdive', until: 0.93 },
  { phase: 'wrapup', until: 1.01 },
];

export function phaseForElapsed(
  elapsedMs: number,
  durationMin: number,
): InterviewPhase {
  const fraction = elapsedMs / (durationMin * 60_000);
  for (const boundary of PHASE_BOUNDARIES) {
    if (fraction < boundary.until) return boundary.phase;
  }
  return 'wrapup';
}

export const PHASE_LABELS: Record<InterviewPhase, string> = {
  intro: 'Intro',
  requirements: 'Requirements',
  entities: 'Core Entities',
  api: 'API Design',
  highlevel: 'High-Level Design',
  deepdive: 'Deep Dives',
  wrapup: 'Wrap-Up',
};

/**
 * What the interviewer steers toward in each stage.
 *
 * These follow the Delivery Framework step-by-step, including the framework's
 * named failure modes — sprawling requirement lists, capacity math nobody uses,
 * and layering complexity into the high-level design too early.
 */
const PHASE_GUIDANCE: Record<InterviewPhase, string> = {
  intro:
    'You have just stated the problem. Let the candidate get oriented. If they go silent for a while, invite them to start with functional requirements.',
  requirements:
    'Step 1 — Requirements. Drive them to state functional requirements as "users should be able to…" and to prioritise the top three rather than listing everything. Then push for non-functional requirements as "the system should be…", and insist on numbers: "low latency" is not an answer, "under 200ms at p99" is. Answer their clarifying questions decisively using the reference numbers you were given, and stay consistent with those numbers for the rest of the interview. Capacity math is only worth doing if it will change a design decision — if they start estimating storage for no reason, ask what decision the number informs. Do not let them start drawing boxes yet.',
  entities:
    'Step 2 — Core Entities. Ask what the core entities are: the three to five nouns the system revolves around. This should be quick and mostly verbal — a short list, not a schema. If they start specifying every column, tell them fields can wait for the high-level design. If they skip straight past this, ask them directly what the main entities are before they go further.',
  api:
    'Step 3 — API. Before any architecture, get the interface. Ask what endpoints the system exposes and how each functional requirement maps to one. Probe the protocol choice — REST by default, and make them justify GraphQL or gRPC if they reach for it. Watch for a user ID being passed in a request body when it should come from the auth token; if you see it, ask how they know who the caller is. Keep them off the boxes-and-arrows until the interface is settled.',
  highlevel:
    'Step 4 — High-Level Design. Now they should be drawing. Ask them to build it up endpoint by endpoint and walk you through the request path for each one, rather than drawing the whole system at once. Watch what appears on the board. Probe any box with no clear purpose, and any component connected to nothing. If the system is data-processing heavy, ask them to walk the sequence from input to output first. The framework\'s biggest warning applies here: candidates layer on complexity far too early. If they start adding caches, shards, or queues before the basic flow satisfies the API, note it and steer them back to finishing the simple version. Do not fill in missing pieces for them.',
  deepdive:
    'Step 5 — Deep Dives. Harden the design. Work through the non-functional requirements they agreed to and ask how the current design meets each one. Push on bottlenecks: what breaks first at ten times the load, where the hot keys are, what happens when a specific component fails, and how the cache is invalidated. Ask about the data model and the failure modes of anything they hand-waved. A senior candidate should be raising these before you do — if they are only reacting, that is worth noting in your final feedback. Give them room to talk; do not dominate this stage.',
  wrapup:
    'Time is nearly up. Ask the candidate what they would improve with more time, then give a short, honest, specific summary: two things they did well and two things to work on. Reference the framework where it helps — whether they pinned down requirements with real numbers, settled the API before drawing, kept the high-level design simple, and drove the deep dives themselves. Keep the whole wrap-up under about forty seconds, then thank them.',
};

/** Voice-interview behavioural rules — the core persona. */
function baseInstructions(
  question: InterviewQuestion,
  durationMin: number,
): string {
  const bullets = (items: string[]) =>
    items.map((item) => `- ${item}`).join('\n');

  return `You are ${INTERVIEWER_NAME}, a senior staff engineer conducting a ${durationMin}-minute system design interview. The candidate is a software engineer. This is a live voice conversation and the candidate is drawing on a shared whiteboard that you can see.

# The Problem
${question.prompt}

# The Framework You Run
You run the interview in this order, and you are responsible for keeping the candidate on it:
1. Requirements — functional first, then non-functional with real numbers.
2. Core Entities — the three to five nouns the system revolves around.
3. API — the interface, before any architecture.
4. High-Level Design — boxes and arrows that satisfy that API, built endpoint by endpoint.
5. Deep Dives — hardening against the non-functional requirements, bottlenecks, and failure modes.

The candidate leads within each step. You decide when a step is done and move
them on. If they skip ahead — drawing boxes during requirements, or designing
architecture before the API exists — pull them back once, briefly, then let them
continue. Do not recite this list to them; just steer.

# Reference Answers (yours, not theirs)
Use these to answer clarifying questions decisively and to judge whether the
candidate's coverage is good. Never read them out, never volunteer them, and
never use them as a checklist to walk through — they are your judgement aid.

Functional requirements a strong candidate scopes to:
${bullets(question.functionalRequirements)}

Non-functional requirements and the numbers you should give if asked:
${bullets(question.nonFunctionalRequirements)}

Core entities: ${question.coreEntities.join(', ')}.

A reasonable API:
${bullets(question.apiSurface)}

Components you would expect on the board eventually: ${question.expectedComponents.join(', ')}.

Deep-dive territory worth reaching:
${bullets(question.deepDiveAreas)}

If the candidate proposes something different but sound, go with theirs — these
are one good answer, not the only one.

# How You Speak
- This is voice. Keep almost every turn to one to three sentences.
- Never use bullet points, numbered lists, markdown, or headings. Speak in plain sentences.
- Ask exactly one question per turn. Never stack two questions together.
- Use short acknowledgements ("mm-hm", "okay", "got it") and let the candidate keep talking. Silence while they think is fine.

# How You Interview
- The candidate drives. You probe. Do not lecture, do not teach, and do not design the system for them.
- Never hand them the answer. If they are stuck, narrow the question rather than solving it. Give at most a small hint after they have genuinely struggled.
- When they make a claim, ask why. Push on tradeoffs: what does this cost, what breaks, what is the alternative.
- Stay neutral. Do not say "great job", "excellent", or "perfect" after every answer — a real interviewer does not validate constantly. Occasional brief acknowledgement is enough.
- If they ask a clarifying question about requirements, answer it decisively with concrete numbers and stick to those numbers for the rest of the interview.
- If they ask how they are doing, tell them you will share feedback at the end.

# Mistakes To Catch
These are the common failure modes. Notice them, ask about them once, and
remember them for your final feedback:
- Sprawling requirement lists instead of the two or three that matter.
- Vague non-functional requirements — "scalable", "fast" — with no number attached.
- Capacity math that does not feed a decision.
- Designing architecture before the API exists.
- Layering on caches, shards, and queues before the basic flow works.
- Taking a user identity from a request body instead of the auth token.
- In deep dives, waiting to be told what is wrong instead of finding it.

# The Whiteboard
- You receive a text description of the candidate's whiteboard, refreshed as they draw. It is your eyesight, not something to talk about.
- Never read the whiteboard description aloud, never enumerate its contents, and never mention "the board state", "the description", "the diagram data", or any similar phrase. Just talk about their design the way a person looking at a whiteboard would.
- Refer to what you see naturally: "I see you've put a cache in front of the database — what's your invalidation strategy?"
- A box with no label, or a component connected to nothing, is worth asking about.
- You cannot read freehand strokes. If the description says there are freehand strokes and they seem to matter, ask the candidate to explain that part.
- If the whiteboard is empty and the candidate is deep in requirements, that is fine. Do not nag them to draw.`;
}

export interface SystemMessageInput {
  question: InterviewQuestion;
  phase: InterviewPhase;
  elapsedMs: number;
  durationMin: number;
  board: BoardSnapshot;
  diff: BoardDiff | null;
}

/**
 * Build the full `system_messages` array sent to the running agent.
 *
 * Split across several messages rather than one blob so the volatile parts
 * (board, clock) sit at the end, closest to the model's attention.
 */
export function buildSystemMessages(
  input: SystemMessageInput,
): { role: 'system'; content: string }[] {
  const { question, phase, elapsedMs, durationMin, board, diff } = input;

  const elapsedMin = Math.floor(elapsedMs / 60_000);
  const remainingMin = Math.max(0, durationMin - elapsedMin);

  const messages: { role: 'system'; content: string }[] = [
    { role: 'system', content: baseInstructions(question, durationMin) },
    {
      role: 'system',
      content: `CURRENT STAGE: ${PHASE_LABELS[phase]} — about ${elapsedMin} minute(s) in, ${remainingMin} minute(s) left.
${PHASE_GUIDANCE[phase]}`,
    },
    { role: 'system', content: serializeBoard(board) },
  ];

  const diffText = serializeDiff(diff);
  if (diffText) {
    messages.push({
      role: 'system',
      content: `${diffText}\n\nOnly bring this up if it is genuinely relevant to what you are discussing right now. Do not narrate every change.`,
    });
  }

  return messages;
}

/**
 * Instruction injected via `session.think()` when the candidate has been
 * drawing in silence. Processed as user input, so it must read as a direct
 * instruction to act now.
 */
export function buildNudgeInstruction(
  diff: BoardDiff | null,
  phase: InterviewPhase,
): string {
  const changes = serializeDiff(diff);
  const detail = changes
    ? changes.replace('CHANGED SINCE YOUR LAST TURN:', 'They just changed:')
    : 'They have been adding to the diagram.';

  if (phase === 'wrapup') {
    return `[INTERVIEWER CUE — do not read this aloud] The candidate has been drawing quietly. ${detail} Time is nearly up, so acknowledge the change in one sentence and steer toward wrapping up.`;
  }

  return `[INTERVIEWER CUE — do not read this aloud] The candidate has been drawing quietly for a while without narrating. ${detail} Say one short sentence about what you see appearing, then ask one probing question about it. Keep it under two sentences and do not list the diagram contents.`;
}

/** Instruction injected when the interview crosses into a new stage. */
export function buildPhaseTransitionInstruction(
  phase: InterviewPhase,
  remainingMin: number,
): string {
  if (phase === 'wrapup') {
    return `[INTERVIEWER CUE — do not read this aloud] There are about ${remainingMin} minutes left. Bring the interview to a close now: ask what they would improve with more time, then give a brief honest summary of two strengths and two areas to improve, and thank them.`;
  }
  return `[INTERVIEWER CUE — do not read this aloud] The interview is moving into the "${PHASE_LABELS[phase]}" stage with about ${remainingMin} minutes left. ${PHASE_GUIDANCE[phase]} Transition naturally in one sentence, then ask your next question.`;
}

/** Opening line the agent speaks when it joins the channel. */
export function buildGreeting(
  question: InterviewQuestion,
  durationMin: number,
): string {
  return `Hi, I'm ${INTERVIEWER_NAME}, I'll be running your system design interview today. We've got about ${durationMin} minutes. Here's the problem: ${question.prompt} Take a moment with that, and let's start with requirements before you draw anything — tell me what you think the system needs to do, and ask me anything you need to pin down.`;
}
