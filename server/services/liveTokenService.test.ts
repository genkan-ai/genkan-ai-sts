// @vitest-environment node

import { Modality } from "@google/genai";
import { describe, expect, it } from "vitest";
import { buildLiveConfig, LIVE_OUTCOME_TOOL } from "./liveTokenService";

describe("Gemini Live constrained configuration", () => {
  it("locks audio, Japanese speech, transcription, barge-in, and the outcome tool", () => {
    const config = buildLiveConfig("Schedar", {
      childSafetyMode: true,
      settings: { deliveryPolicy: "notify_only", updatedAt: "2026-07-22T00:00:00Z" },
      profile: {
        householdName: "横倉",
        residentNames: ["横倉 琉伊"],
        updatedAt: "2026-07-22T00:00:00Z",
      },
    });
    expect(config.responseModalities).toEqual([Modality.AUDIO]);
    expect(config.speechConfig).toEqual({
      voiceConfig: { prebuiltVoiceConfig: { voiceName: "Schedar" } },
    });
    expect(config.inputAudioTranscription).toEqual({});
    expect(config.outputAudioTranscription).toEqual({});
    expect(config.tools?.[0]).toMatchObject({
      functionDeclarations: [{ name: LIVE_OUTCOME_TOOL }],
    });
    expect(String(config.systemInstruction)).toContain("標準的な現代日本語（共通語）");
    expect(String(config.systemInstruction)).toContain("英語風・外国語風のアクセント");
    expect(String(config.systemInstruction)).toContain("ひゃくとおばん");
    expect(String(config.systemInstruction)).toContain(
      "位置、暗証番号、部屋番号、操作方法を推測・創作しない",
    );
    expect(String(config.systemInstruction)).toContain("必要か不要かも断定せず");
    expect(String(config.systemInstruction)).toContain("方針提示は会話終了の合図ではない");
    expect(String(config.systemInstruction)).toContain("自分から一方的に会話を打ち切らない");
    expect(String(config.systemInstruction)).not.toContain("GEMINI_API_KEY");
  });
});
