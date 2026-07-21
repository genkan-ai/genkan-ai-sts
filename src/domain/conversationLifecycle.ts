import { type CompletionReason, DEFAULT_MAX_CONVERSATION_TURNS } from "./visit";

export const LIVE_INACTIVITY_MS = 10_000;
export const LIVE_SPEECH_RMS_THRESHOLD = 0.02;

const visitorClosedConversation = (text: string): boolean =>
  /(?:ありがとうございました|わかりました|分かりました|承知しました|失礼します|出直します|また来ます|帰ります|結構です|さようなら)/u.test(
    text,
  );

export const completionReasonAfterVisitorTurn = (
  text: string,
  turnCount: number,
): Extract<CompletionReason, "visitor_ended" | "max_turns"> | undefined => {
  if (visitorClosedConversation(text)) return "visitor_ended";
  if (turnCount >= DEFAULT_MAX_CONVERSATION_TURNS) return "max_turns";
  return undefined;
};

export const hasLiveVoiceActivity = (rms: number): boolean => rms >= LIVE_SPEECH_RMS_THRESHOLD;
