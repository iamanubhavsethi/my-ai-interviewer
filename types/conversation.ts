import type { RTMClient } from 'agora-rtm';

export interface AgoraTokenData {
  token: string;
  uid: string;
  channel: string;
  agentId?: string;
}

export interface ClientStartRequest {
  requester_id: string;
  channel_name: string;
  /** Interview question id from `lib/interview/prompts`. Falls back to the first question. */
  question_id?: string;
  /** Total interview length in minutes; drives phase pacing. Defaults to 30. */
  duration_min?: number;
}

export interface StopConversationRequest {
  agent_id: string;
}

export interface AgentResponse {
  agent_id: string;
  create_ts: number;
  state: string;
}

export interface AgoraRenewalTokens {
  rtcToken: string;
  rtmToken: string;
}

export interface ConversationComponentProps {
  agoraData: AgoraTokenData;
  rtmClient: RTMClient;
  /** Interview question id — must match the one sent to /api/invite-agent. */
  questionId: string;
  /** Total interview length in minutes; drives stage pacing. */
  durationMin: number;
  onTokenWillExpire: (uid: string) => Promise<AgoraRenewalTokens>;
  onEndConversation: () => void;
}
