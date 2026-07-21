import type { VisitEvent } from "./events";
import type {
  AutomatedOutcome,
  CompletionReason,
  DeliveryPolicy,
  LiveOutcomeProposal,
  ResidentAutomationSettings,
  ResidentProfile,
  Speaker,
  VisitEndReason,
  VisitSession,
  VisitSummary,
} from "./visit";

export interface VisitMutationResponse {
  session: VisitSession;
}

export interface LiveVisitStartResponse extends VisitMutationResponse {
  live: {
    token: string;
    model: string;
    expiresAt: string;
  };
}

export interface LiveTranscriptRequest {
  speaker: Speaker;
  text: string;
  responseId?: string;
}

export interface LiveOutcomeRequest {
  proposal: LiveOutcomeProposal;
}

export interface LiveOutcomeResponse extends VisitMutationResponse {
  accepted: true;
  outcome: AutomatedOutcome;
  summary: VisitSummary;
}

export interface LivePlaybackCompleteRequest {
  reason?: CompletionReason;
  responseId?: string;
}

export interface VisitListResponse {
  visits: VisitSession[];
}

export interface VisitDetailResponse {
  session: VisitSession;
  events: VisitEvent[];
}

export interface TextTurnRequest {
  text: string;
}

export interface EndVisitRequest {
  reason: VisitEndReason;
}

export interface ResidentSettingsResponse {
  settings: ResidentAutomationSettings;
}

export interface UpdateResidentSettingsRequest {
  deliveryPolicy: DeliveryPolicy;
}

export interface ResidentProfileResponse {
  profile: ResidentProfile;
}

export interface UpdateResidentProfileRequest {
  householdName: string;
  residentNames: string[];
}

export interface HealthResponse {
  status: "ok" | "degraded";
  services: {
    app: boolean;
    database: boolean;
    geminiLiveConfigured: boolean;
  };
}

export interface ApiErrorResponse {
  error: string;
  code: string;
}
