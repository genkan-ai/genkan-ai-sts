// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { LiveOutcomeProposal } from "../../src/domain/visit";
import { applyLiveOutcomePolicy } from "./liveOutcomePolicy";

const proposal = (overrides: Partial<LiveOutcomeProposal> = {}): LiveOutcomeProposal => ({
  category: "delivery",
  risk: "low",
  confidence: 0.95,
  reason: "所属と荷物を確認",
  visitorName: "山田運輸",
  purpose: "荷物の配達",
  requestedAction: "置き配",
  aiResponse: "宅配ボックスへお願いします。",
  nextAction: "居住者が配達を確認する",
  ...overrides,
});

describe("Live outcome policy", () => {
  it("applies the resident delivery policy only to confident low-risk delivery", () => {
    expect(applyLiveOutcomePolicy(proposal(), "delivery_box")).toMatchObject({
      outcome: "delivery_instructed",
      summary: { appliedDeliveryPolicy: "delivery_box" },
    });
    expect(applyLiveOutcomePolicy(proposal({ confidence: 0.4 }), "delivery_box").outcome).toBe(
      "return_requested",
    );
  });

  it("overrides model wording with a safe declined outcome for solicitation", () => {
    expect(
      applyLiveOutcomePolicy(proposal({ category: "sales", risk: "medium" }), "leave_at_door")
        .outcome,
    ).toBe("declined");
  });
});
