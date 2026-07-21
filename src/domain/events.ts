import type { AutomatedOutcome, TranscriptEntry, VisitClassification, VisitSummary } from "./visit";

export interface VisitEventPayloads {
  "visit.started": { mode: "simulator" | "live" };
  "dialogue.started": { greeting: string };
  "utterance.received": { utterance: TranscriptEntry };
  "live.connected": { model: string };
  "live.interrupted": Record<string, never>;
  "live.audio_completed": { responseId?: string };
  "purpose.classified": { classification: VisitClassification };
  "response.generated": { response: TranscriptEntry };
  "summary.generated": { summary: VisitSummary };
  "notification.requested": { summary: VisitSummary };
  "visit.ended": { outcome: AutomatedOutcome };
  "visit.failed": { reason: string };
}

export type VisitEventType = keyof VisitEventPayloads;

export type VisitEvent<T extends VisitEventType = VisitEventType> = {
  [K in T]: {
    id: string;
    type: K;
    sessionId: string;
    occurredAt: string;
    payload: VisitEventPayloads[K];
  };
}[T];

export const eventLabels: Record<VisitEventType, string> = {
  "visit.started": "来訪開始",
  "dialogue.started": "対話開始",
  "utterance.received": "発話受信",
  "live.connected": "Live API接続",
  "live.interrupted": "割り込み検出",
  "live.audio_completed": "音声再生完了",
  "purpose.classified": "用件分類",
  "response.generated": "応答生成",
  "summary.generated": "要約生成",
  "notification.requested": "通知要求",
  "visit.ended": "来訪終了",
  "visit.failed": "来訪失敗",
};
