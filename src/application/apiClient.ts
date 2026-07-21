import type {
  ApiErrorResponse,
  HealthResponse,
  LiveOutcomeRequest,
  LiveOutcomeResponse,
  LivePlaybackCompleteRequest,
  LiveTranscriptRequest,
  LiveVisitStartResponse,
  ResidentProfileResponse,
  ResidentSettingsResponse,
  VisitDetailResponse,
  VisitListResponse,
  VisitMutationResponse,
} from "../domain/api";
import type { DeliveryPolicy, ResidentProfile, VisitEndReason } from "../domain/visit";

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const request = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, init);
  if (!response.ok) {
    let payload: ApiErrorResponse | undefined;
    try {
      payload = (await response.json()) as ApiErrorResponse;
    } catch {
      payload = undefined;
    }
    throw new ApiClientError(
      payload?.error ?? `Request failed with HTTP ${response.status}`,
      payload?.code ?? "REQUEST_FAILED",
      response.status,
    );
  }
  return (await response.json()) as T;
};

export const visitApi = {
  start: (): Promise<LiveVisitStartResponse> => request("/api/live/visits", { method: "POST" }),

  connected: (sessionId: string, model: string): Promise<VisitMutationResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/connected`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
    }),

  transcript: (sessionId: string, payload: LiveTranscriptRequest): Promise<VisitMutationResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/transcripts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  outcome: (sessionId: string, payload: LiveOutcomeRequest): Promise<LiveOutcomeResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/outcomes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  playbackComplete: (
    sessionId: string,
    payload: LivePlaybackCompleteRequest = {},
  ): Promise<VisitMutationResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/playback-complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  interrupted: (sessionId: string): Promise<VisitMutationResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/interrupted`, { method: "POST" }),

  end: (
    sessionId: string,
    reason: VisitEndReason = "visitor_ended",
  ): Promise<VisitMutationResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/end`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }),

  fail: (sessionId: string, reason: string): Promise<VisitMutationResponse> =>
    request(`/api/live/visits/${encodeURIComponent(sessionId)}/fail`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }),

  list: (): Promise<VisitListResponse> => request("/api/visits"),

  detail: (sessionId: string): Promise<VisitDetailResponse> =>
    request(`/api/visits/${encodeURIComponent(sessionId)}`),

  health: (): Promise<HealthResponse> => request("/api/health"),
};

export const residentApi = {
  list: (): Promise<VisitListResponse> => request("/api/resident/visits"),

  detail: (sessionId: string): Promise<VisitDetailResponse> =>
    request(`/api/resident/visits/${encodeURIComponent(sessionId)}`),

  settings: (): Promise<ResidentSettingsResponse> => request("/api/resident/settings"),

  updateSettings: (deliveryPolicy: DeliveryPolicy): Promise<ResidentSettingsResponse> =>
    request("/api/resident/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deliveryPolicy }),
    }),

  profile: (): Promise<ResidentProfileResponse> => request("/api/resident/profile"),

  updateProfile: (
    profile: Pick<ResidentProfile, "householdName" | "residentNames">,
  ): Promise<ResidentProfileResponse> =>
    request("/api/resident/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    }),
};
