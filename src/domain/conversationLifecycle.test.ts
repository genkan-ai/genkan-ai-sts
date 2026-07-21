// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  completionReasonAfterVisitorTurn,
  hasLiveVoiceActivity,
  LIVE_INACTIVITY_MS,
  LIVE_SPEECH_RMS_THRESHOLD,
} from "./conversationLifecycle";

describe("conversation lifecycle parity", () => {
  it("keeps an established purpose conversational until the visitor closes", () => {
    expect(completionReasonAfterVisitorTurn("宅配ボックスはどこですか。", 2)).toBeUndefined();
    expect(completionReasonAfterVisitorTurn("わかりました。失礼します。", 3)).toBe("visitor_ended");
  });

  it("keeps the same eight-turn and ten-second safety ceilings as the TTS flow", () => {
    expect(completionReasonAfterVisitorTurn("もう一点あります。", 7)).toBeUndefined();
    expect(completionReasonAfterVisitorTurn("もう一点あります。", 8)).toBe("max_turns");
    expect(LIVE_INACTIVITY_MS).toBe(10_000);
  });

  it("uses the TTS voice activity threshold for the inactivity timer", () => {
    expect(hasLiveVoiceActivity(LIVE_SPEECH_RMS_THRESHOLD - 0.001)).toBe(false);
    expect(hasLiveVoiceActivity(LIVE_SPEECH_RMS_THRESHOLD)).toBe(true);
  });
});
