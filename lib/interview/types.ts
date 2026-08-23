/**
 * Shared interview types.
 *
 * These describe the *semantic* view of the whiteboard — the shape the AI
 * interviewer actually reads. Excalidraw's raw element list is flattened into
 * this graph by `lib/interview/board.ts` before it ever reaches the model.
 */

/** Component categories the interviewer reasons about. */
export type BoardNodeKind =
  | 'client'
  | 'gateway'
  | 'balancer'
  | 'service'
  | 'database'
  | 'cache'
  | 'queue'
  | 'storage'
  | 'cdn'
  | 'search'
  | 'analytics'
  | 'external'
  | 'component';

export interface BoardNode {
  id: string;
  kind: BoardNodeKind;
  /** Text the candidate typed inside the shape. Empty when the box is unlabeled. */
  label: string;
  x: number;
  y: number;
}

export interface BoardEdge {
  id: string;
  /** Node id, or null when the arrow dangles without a resolvable endpoint. */
  fromId: string | null;
  toId: string | null;
  /** Text bound to the arrow (e.g. "read-through", "gRPC"). */
  label: string;
}

export interface BoardNote {
  id: string;
  text: string;
}

/** A complete, model-readable picture of the whiteboard at one instant. */
export interface BoardSnapshot {
  nodes: BoardNode[];
  edges: BoardEdge[];
  notes: BoardNote[];
  /** Freehand strokes are counted but not machine-readable. */
  sketchStrokes: number;
  /** Increments on every meaningful change; lets the model spot staleness. */
  version: number;
  capturedAt: number;
}

/** What changed between two snapshots — the "JUST CHANGED" line the agent reacts to. */
export interface BoardDiff {
  addedNodes: BoardNode[];
  removedNodes: BoardNode[];
  renamedNodes: { from: string; to: string }[];
  addedEdges: { from: string; to: string; label: string }[];
  removedEdges: { from: string; to: string; label: string }[];
  addedNotes: string[];
}

/**
 * Interview length, in minutes.
 *
 * Fixed rather than user-selectable: the Delivery Framework's step budget
 * (requirements 5min, entities 2min, API 5min, high-level 10-15min, deep dives
 * 10min) is written for a 35-45 minute interview. Shorter runs compress the
 * deep dives to the point where the most valuable part of the interview
 * effectively disappears.
 */
export const INTERVIEW_DURATION_MIN = 45;

/**
 * Stages of the Hello Interview "Delivery Framework".
 *
 * @see https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery
 *
 * `intro` and `wrapup` bracket the framework's own five steps. The framework
 * folds scale and bottlenecks into Deep Dives rather than making them a
 * separate step, and treats Data Flow as optional — it is handled as guidance
 * inside `highlevel` rather than as a stage, so it doesn't get forced onto
 * questions that have no meaningful pipeline.
 */
export const INTERVIEW_PHASES = [
  'intro',
  'requirements',
  'entities',
  'api',
  'highlevel',
  'deepdive',
  'wrapup',
] as const;

export type InterviewPhase = (typeof INTERVIEW_PHASES)[number];

export interface InterviewQuestion {
  id: string;
  /** The product being designed, named the way interviewers actually say it. */
  title: string;
  /** Short descriptor of the system, shown under the title on the setup card. */
  subtitle: string;
  /** Read aloud to the candidate as the opening problem statement. */
  prompt: string;
  /** "Users should be able to…" — what a strong candidate scopes to. */
  functionalRequirements: string[];
  /**
   * "The system should be…" — quantified targets. The interviewer answers
   * clarifying questions from these so its numbers stay consistent all session.
   */
  nonFunctionalRequirements: string[];
  /** The 3–5 nouns the design revolves around. */
  coreEntities: string[];
  /** Endpoints a reasonable API exposes. */
  apiSurface: string[];
  /** Bottlenecks and tradeoffs a strong candidate reaches in deep dives. */
  deepDiveAreas: string[];
  /** Components the interviewer expects to eventually appear on the board. */
  expectedComponents: string[];
}

/** Client → server payload for a whiteboard context push. */
export interface BoardPushRequest {
  agent_id: string;
  channel_name: string;
  question_id: string;
  phase: InterviewPhase;
  elapsed_ms: number;
  board: BoardSnapshot;
  diff: BoardDiff | null;
  /** When true, the agent is also asked to proactively comment on the change. */
  nudge?: boolean;
  /** When set, the agent is told to move the interview into this phase. */
  phase_changed_to?: InterviewPhase | null;
}

export interface BoardPushResponse {
  ok: boolean;
  pushed: boolean;
  nudged: boolean;
  error?: string;
}
