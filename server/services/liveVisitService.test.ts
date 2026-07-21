// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SqliteStore } from "../adapters/sqliteStore";
import type { LiveTokenIssuer } from "./liveTokenService";
import { LiveVisitService } from "./liveVisitService";

const tokenIssuer: LiveTokenIssuer = {
  configured: () => true,
  issue: async () => ({
    token: "ephemeral-test-token",
    model: "gemini-live-test",
    expiresAt: "2026-07-22T00:30:00.000Z",
  }),
};

describe("LiveVisitService", () => {
  it("keeps talking after policy selection, then waits for the closing playback", async () => {
    const store = new SqliteStore(":memory:");
    let index = 0;
    const service = new LiveVisitService({
      store,
      tokenIssuer,
      retentionDays: 7,
      childSafetyMode: true,
      now: () => new Date("2026-07-22T00:00:00.000Z"),
      idFactory: () => `id-${++index}`,
    });
    const started = await service.startVisit();
    service.recordTranscript(started.session.id, "visitor", "山田運輸です。配達です。");
    service.recordTranscript(started.session.id, "ai", "宅配ボックスへお願いします。");
    const proposed = service.proposeOutcome(started.session.id, {
      category: "delivery",
      risk: "low",
      confidence: 0.95,
      reason: "配達業者と用件を確認",
      visitorName: "山田運輸",
      purpose: "荷物の配達",
      requestedAction: "荷物を渡す",
      aiResponse: "宅配ボックスへお願いします。",
      nextAction: "居住者が配達を確認する",
    });

    expect(proposed.session.status).toBe("in_conversation");
    expect(proposed.session.pendingCompletionReason).toBeUndefined();

    const followUp = service.recordTranscript(
      started.session.id,
      "visitor",
      "宅配ボックスはどこですか。",
    );
    expect(followUp.session).toMatchObject({ status: "in_conversation", turnCount: 2 });
    expect(followUp.session.pendingCompletionReason).toBeUndefined();
    service.recordTranscript(started.session.id, "ai", "玄関右手のボックスをご利用ください。");

    const closing = service.recordTranscript(
      started.session.id,
      "visitor",
      "わかりました。失礼します。",
    );
    expect(closing.session).toMatchObject({
      status: "in_conversation",
      pendingCompletionReason: "visitor_ended",
    });
    service.recordTranscript(started.session.id, "ai", "ありがとうございます。失礼いたします。");
    const completed = service.completePlayback(started.session.id, "visitor_ended");
    expect(completed).toMatchObject({ status: "completed", automatedOutcome: "notified" });
    expect(completed.pendingCompletionReason).toBeUndefined();
    service.completePlayback(started.session.id);
    expect(
      service
        .listEvents(started.session.id)
        .filter((event) => event.type === "notification.requested"),
    ).toHaveLength(1);
    service.close();
    store.close();
  });
});
