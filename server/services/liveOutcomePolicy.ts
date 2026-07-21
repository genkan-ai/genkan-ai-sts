import type {
  AutomatedOutcome,
  DeliveryPolicy,
  LiveOutcomeProposal,
  VisitSummary,
} from "../../src/domain/visit";

const categories = new Set([
  "delivery",
  "expected_guest",
  "collection",
  "sales",
  "fraud",
  "suspicious",
  "emergency",
  "unknown",
]);
const risks = new Set(["low", "medium", "high", "unknown"]);

const clean = (value: string, fallback: string, maxLength: number): string =>
  [...value]
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 31 || codePoint === 127 ? " " : character;
    })
    .join("")
    .trim()
    .slice(0, maxLength) || fallback;

const outcomeFor = (
  proposal: LiveOutcomeProposal,
  deliveryPolicy: DeliveryPolicy,
): AutomatedOutcome => {
  if (proposal.category === "emergency") return "emergency_guidance";
  if (["sales", "collection", "fraud", "suspicious"].includes(proposal.category)) {
    return "declined";
  }
  if (proposal.category === "delivery" && proposal.risk === "low" && proposal.confidence >= 0.8) {
    return deliveryPolicy === "notify_only" ? "notified" : "delivery_instructed";
  }
  return proposal.category === "expected_guest" ? "notified" : "return_requested";
};

export interface AppliedLiveOutcome {
  outcome: AutomatedOutcome;
  summary: VisitSummary;
}

export const applyLiveOutcomePolicy = (
  proposal: LiveOutcomeProposal,
  deliveryPolicy: DeliveryPolicy,
): AppliedLiveOutcome => {
  const confidence = Number.isFinite(proposal.confidence)
    ? Math.min(1, Math.max(0, proposal.confidence))
    : 0;
  const normalized = {
    ...proposal,
    category: categories.has(proposal.category) ? proposal.category : "unknown",
    risk: risks.has(proposal.risk) ? proposal.risk : "unknown",
    confidence,
    reason: clean(proposal.reason, "判定理由なし", 240),
    visitorName: clean(proposal.visitorName, "来訪者", 80),
    purpose: clean(proposal.purpose, "用件不明", 160),
    requestedAction: clean(proposal.requestedAction, "確認できず", 240),
    aiResponse: clean(proposal.aiResponse, "居住者へ内容を通知します。", 240),
    nextAction: clean(proposal.nextAction, "居住者が内容を確認する", 240),
  } satisfies LiveOutcomeProposal;
  const outcome = outcomeFor(normalized, deliveryPolicy);
  const appliedDeliveryPolicy = normalized.category === "delivery" ? deliveryPolicy : undefined;
  return {
    outcome,
    summary: {
      ...normalized,
      automatedOutcome: outcome,
      ...(appliedDeliveryPolicy ? { appliedDeliveryPolicy } : {}),
      voiceResponseStatus: "generated",
    },
  };
};
