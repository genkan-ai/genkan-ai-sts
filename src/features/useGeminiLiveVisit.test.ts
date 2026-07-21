import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VisitSession, VisitSummary } from "../domain/visit";

const mocks = vi.hoisted(() => ({
  callbacks: undefined as
    | {
        onOpen: () => void;
        onMessage: (message: unknown) => void;
        onError: (reason: string) => void;
        onClose: () => void;
      }
    | undefined,
  list: vi.fn(),
  start: vi.fn(),
  connected: vi.fn(),
  transcript: vi.fn(),
  outcome: vi.fn(),
  interrupted: vi.fn(),
  playbackComplete: vi.fn(),
  end: vi.fn(),
  fail: vi.fn(),
  sendToolResponse: vi.fn(),
}));

vi.mock("../application/apiClient", () => ({
  ApiClientError: class ApiClientError extends Error {
    code = "TEST";
  },
  visitApi: {
    list: mocks.list,
    start: mocks.start,
    connected: mocks.connected,
    transcript: mocks.transcript,
    outcome: mocks.outcome,
    interrupted: mocks.interrupted,
    playbackComplete: mocks.playbackComplete,
    end: mocks.end,
    fail: mocks.fail,
  },
}));

vi.mock("../live/GeminiLiveClient", () => ({
  GeminiLiveClient: class GeminiLiveClient {
    constructor(callbacks: NonNullable<typeof mocks.callbacks>) {
      mocks.callbacks = callbacks;
    }
    async connect() {
      mocks.callbacks?.onOpen();
    }
    begin() {}
    sendAudio() {}
    sendText() {}
    sendToolResponse(...args: unknown[]) {
      mocks.sendToolResponse(...args);
    }
    close() {}
  },
}));

vi.mock("../live/MicrophonePcmStream", () => ({
  MicrophonePcmStream: class MicrophonePcmStream {
    async start() {}
    async stop() {}
  },
}));

vi.mock("../live/PcmPlaybackQueue", () => ({
  PcmPlaybackQueue: class PcmPlaybackQueue {
    async resume() {}
    enqueueBase64() {}
    clear() {}
    async whenIdle() {}
    async close() {}
  },
}));

import { useGeminiLiveVisit } from "./useGeminiLiveVisit";

const activeSession: VisitSession = {
  id: "visit-1",
  startedAt: "2026-07-22T00:00:00.000Z",
  deadlineAt: "2026-07-22T00:01:30.000Z",
  status: "in_conversation",
  mode: "live",
  turnCount: 1,
  transcript: [],
};

const summary: VisitSummary = {
  category: "delivery",
  risk: "low",
  confidence: 0.95,
  reason: "配達",
  visitorName: "山田運輸",
  purpose: "荷物の配達",
  requestedAction: "配達",
  aiResponse: "宅配ボックスをご利用ください。",
  nextAction: "居住者が確認する",
  automatedOutcome: "notified",
};

describe("Gemini Live conversation lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("AudioContext", class AudioContext {});
    mocks.callbacks = undefined;
    mocks.list.mockResolvedValue({ visits: [] });
    mocks.start.mockResolvedValue({
      session: activeSession,
      live: { token: "ephemeral", model: "gemini-live-test", expiresAt: "later" },
    });
    mocks.connected.mockResolvedValue({ session: activeSession });
    mocks.transcript.mockResolvedValue({ session: activeSession });
    mocks.outcome.mockResolvedValue({
      session: { ...activeSession, pendingOutcome: "notified", pendingSummary: summary },
      accepted: true,
      outcome: "notified",
      summary,
    });
    mocks.end.mockResolvedValue({
      session: {
        ...activeSession,
        status: "completed",
        automatedOutcome: "notified",
        summary: { ...summary, completionReason: "inactivity" },
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("does not end when the outcome tool succeeds and waits for ten seconds of inactivity", async () => {
    const { result, unmount } = renderHook(() => useGeminiLiveVisit());
    await act(async () => {
      await result.current.startVisit();
    });

    await act(async () => {
      mocks.callbacks?.onMessage({
        data: "AA==",
        toolCall: {
          functionCalls: [
            {
              id: "tool-1",
              name: "propose_visit_outcome",
              args: {
                category: "delivery",
                risk: "low",
                confidence: 0.95,
                reason: "配達",
                visitorName: "山田運輸",
                purpose: "荷物の配達",
                requestedAction: "配達",
                aiResponse: "宅配ボックスをご利用ください。",
                nextAction: "居住者が確認する",
              },
            },
          ],
        },
        serverContent: {
          outputTranscription: { text: "宅配ボックスをご利用ください。", finished: true },
          turnComplete: true,
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.outcome).toHaveBeenCalledOnce();
    expect(mocks.playbackComplete).not.toHaveBeenCalled();
    expect(mocks.end).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_999);
    });
    expect(mocks.end).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mocks.end).toHaveBeenCalledWith("visit-1", "inactivity");
    expect(mocks.playbackComplete).not.toHaveBeenCalled();
    unmount();
  });
});
