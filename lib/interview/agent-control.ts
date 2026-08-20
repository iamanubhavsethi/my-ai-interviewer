/**
 * Server-side control plane for a *running* agent session.
 *
 * `AgentSession` only exists inside the request that started the agent, so later
 * requests can't hold a reference to it. Instead we rebuild the same two calls
 * the SDK makes internally — a fresh ConvoAI auth token plus the raw Fern
 * client — which is what lets any route steer an already-running interview.
 *
 * Import from route handlers only; this reads server-only credentials.
 */

import {
  AgoraClient,
  Area,
  generateConvoAIToken,
  ThinkOnListeningActionInterrupt,
  ThinkOnSpeakingActionIgnore,
  ThinkOnThinkingActionIgnore,
} from 'agora-agents';

export interface AgentTarget {
  agentId: string;
  /** Must match the channel the agent joined — the auth token is scoped to it. */
  channel: string;
  agentUid: string;
}

function readCredentials() {
  const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID;
  const appCertificate = process.env.NEXT_AGORA_APP_CERTIFICATE;
  if (!appId || !appCertificate) {
    throw new Error(
      'Missing Agora configuration. Set NEXT_PUBLIC_AGORA_APP_ID and NEXT_AGORA_APP_CERTIFICATE.',
    );
  }
  return { appId, appCertificate };
}

/**
 * ConvoAI REST auth header for app-credentials mode.
 *
 * Regenerated per call rather than cached — token generation is cheap and this
 * avoids serving a stale token from a warm serverless instance.
 */
function convoAIHeaders(target: AgentTarget) {
  const { appId, appCertificate } = readCredentials();
  const uid = Number.parseInt(target.agentUid, 10);
  if (Number.isNaN(uid)) {
    throw new Error(`agentUid must be numeric, received "${target.agentUid}"`);
  }
  const token = generateConvoAIToken({
    appId,
    appCertificate,
    channelName: target.channel,
    uid,
  });
  return { Authorization: `agora token=${token}` };
}

function buildClient() {
  const { appId, appCertificate } = readCredentials();
  // area: change to Area.EU or Area.AP for European or Asia-Pacific deployments.
  return new AgoraClient({ area: Area.US, appId, appCertificate });
}

/**
 * Replace the system messages prepended to every subsequent LLM request.
 *
 * This is the whiteboard's path into the model. The update takes effect on the
 * agent's *next* LLM call, so push before triggering a turn, not after.
 */
export async function pushSystemMessages(
  target: AgentTarget,
  messages: { role: 'system'; content: string }[],
): Promise<void> {
  const { appId } = readCredentials();
  const client = buildClient();
  await client.agents.update(
    {
      appid: appId,
      agentId: target.agentId,
      properties: {
        llm: {
          system_messages: messages as unknown as Record<string, unknown>[],
        },
      },
    },
    { headers: convoAIHeaders(target) },
  );
}

/**
 * Inject an instruction into the live pipeline, making the agent speak
 * unprompted.
 *
 * The engine treats the text as user input, so it must read as a direct
 * instruction. Actions are chosen so the agent only ever interjects while it is
 * idle: it never cuts off its own speech, and never derails a turn it is
 * already thinking about.
 */
export async function injectInstruction(
  target: AgentTarget,
  text: string,
): Promise<void> {
  const { appId } = readCredentials();
  const client = buildClient();
  await client.agentManagement.agentThink(
    {
      appid: appId,
      agentId: target.agentId,
      text,
      // Idle → start a new turn now. Inject would only stash it as context.
      on_listening_action: ThinkOnListeningActionInterrupt,
      on_thinking_action: ThinkOnThinkingActionIgnore,
      on_speaking_action: ThinkOnSpeakingActionIgnore,
      // The candidate can always talk over a proactive interjection.
      interruptable: true,
    },
    { headers: convoAIHeaders(target) },
  );
}

/** True when the agent is gone (stopped, timed out, or never existed). */
export function isAgentGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const maybe = error as { statusCode?: number };
  return maybe.statusCode === 404;
}
