import { NextRequest, NextResponse } from 'next/server';
import {
  injectInstruction,
  isAgentGone,
  pushSystemMessages,
  type AgentTarget,
} from '@/lib/interview/agent-control';
import {
  buildNudgeInstruction,
  buildPhaseTransitionInstruction,
  buildSystemMessages,
  findQuestion,
} from '@/lib/interview/prompts';
import { DEFAULT_AGENT_UID } from '@/lib/agora';
import type {
  BoardPushRequest,
  BoardPushResponse,
} from '@/lib/interview/types';

const agentUid = process.env.NEXT_PUBLIC_AGENT_UID ?? String(DEFAULT_AGENT_UID);

/**
 * Best-effort per-agent throttle.
 *
 * The client already debounces, but a re-render storm or a second tab must not
 * turn into a burst of control-plane calls. Module-level state is intentionally
 * fine here: on a cold serverless instance the worst case is one extra push.
 */
const MIN_PUSH_INTERVAL_MS = 1200;
const lastPushAt = new Map<string, number>();

function tooSoon(agentId: string): boolean {
  const previous = lastPushAt.get(agentId);
  const now = Date.now();
  if (previous && now - previous < MIN_PUSH_INTERVAL_MS) return true;
  lastPushAt.set(agentId, now);
  return false;
}

/**
 * Push the current whiteboard into a running agent's system prompt, and
 * optionally make it speak up about what just changed.
 *
 * Ordering matters: `pushSystemMessages` only affects the *next* LLM request, so
 * the context update must land before any instruction that triggers a turn.
 */
export async function POST(request: NextRequest) {
  let body: BoardPushRequest;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { agent_id, channel_name } = body;
  if (!agent_id || !channel_name) {
    return NextResponse.json(
      { error: 'agent_id and channel_name are required' },
      { status: 400 },
    );
  }

  const target: AgentTarget = {
    agentId: agent_id,
    channel: channel_name,
    agentUid,
  };

  // Phase transitions and nudges are the whole point of the call — never drop
  // those to the throttle, only the routine board refreshes.
  const isPriority = Boolean(body.nudge || body.phase_changed_to);
  if (!isPriority && tooSoon(agent_id)) {
    return NextResponse.json({
      ok: true,
      pushed: false,
      nudged: false,
    } as BoardPushResponse);
  }

  const question = findQuestion(body.question_id);
  const durationMin = body.duration_min > 0 ? body.duration_min : 30;

  try {
    await pushSystemMessages(
      target,
      buildSystemMessages({
        question,
        phase: body.phase,
        elapsedMs: body.elapsed_ms ?? 0,
        durationMin,
        board: body.board,
        diff: body.diff,
      }),
    );
  } catch (error) {
    if (isAgentGone(error)) {
      return NextResponse.json({
        ok: false,
        pushed: false,
        nudged: false,
        error: 'agent-gone',
      } as BoardPushResponse);
    }
    console.error('[interview] Failed to push board context:', error);
    return NextResponse.json(
      {
        ok: false,
        pushed: false,
        nudged: false,
        error: error instanceof Error ? error.message : 'push-failed',
      } as BoardPushResponse,
      { status: 500 },
    );
  }

  let nudged = false;
  const instruction = body.phase_changed_to
    ? buildPhaseTransitionInstruction(
        body.phase_changed_to,
        Math.max(0, durationMin - Math.floor((body.elapsed_ms ?? 0) / 60_000)),
      )
    : body.nudge
      ? buildNudgeInstruction(body.diff, body.phase)
      : null;

  if (instruction) {
    try {
      await injectInstruction(target, instruction);
      nudged = true;
    } catch (error) {
      // A failed interjection is cosmetic — the context push already landed,
      // so the agent still sees the board on the candidate's next turn.
      console.error('[interview] Failed to inject instruction:', error);
    }
  }

  return NextResponse.json({
    ok: true,
    pushed: true,
    nudged,
  } as BoardPushResponse);
}
