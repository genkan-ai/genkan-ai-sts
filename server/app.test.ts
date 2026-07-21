// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { LiveVisitStartResponse } from "../src/domain/api";
import { SqliteStore } from "./adapters/sqliteStore";
import { createApp } from "./app";
import { loadConfig } from "./config";
import type { LiveTokenIssuer } from "./services/liveTokenService";
import { LiveVisitService } from "./services/liveVisitService";

describe("Live API server", () => {
  it("never exposes the long-lived API key and finalizes only after playback completion", async () => {
    const store = new SqliteStore(":memory:");
    const tokenIssuer: LiveTokenIssuer = {
      configured: () => true,
      issue: async () => ({
        token: "short-lived",
        model: "gemini-live-test",
        expiresAt: "2026-07-22T00:30:00Z",
      }),
    };
    const service = new LiveVisitService({
      store,
      tokenIssuer,
      retentionDays: 7,
      childSafetyMode: true,
    });
    const app = await createApp({
      config: loadConfig({ DATABASE_PATH: ":memory:", GEMINI_API_KEY: "long-lived-secret" }),
      visitService: service,
      store,
    });
    const start = await app.inject({ method: "POST", url: "/api/live/visits" });
    const started = start.json<LiveVisitStartResponse>();
    expect(JSON.stringify(started)).not.toContain("long-lived-secret");

    const proposal = await app.inject({
      method: "POST",
      url: `/api/live/visits/${started.session.id}/outcomes`,
      payload: {
        proposal: {
          category: "sales",
          risk: "medium",
          confidence: 0.9,
          reason: "営業訪問",
          visitorName: "営業担当",
          purpose: "勧誘",
          requestedAction: "説明",
          aiResponse: "お断りします。",
          nextAction: "退去を依頼する",
        },
      },
    });
    expect(proposal.json().session.status).toBe("in_conversation");
    const completed = await app.inject({
      method: "POST",
      url: `/api/live/visits/${started.session.id}/playback-complete`,
      payload: {},
    });
    expect(completed.json().session).toMatchObject({
      status: "completed",
      automatedOutcome: "declined",
    });
    await app.close();
  });
});
