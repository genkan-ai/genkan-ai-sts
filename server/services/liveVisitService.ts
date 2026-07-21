import { randomUUID } from "node:crypto";
import { completionReasonAfterVisitorTurn } from "../../src/domain/conversationLifecycle";
import type { VisitEvent, VisitEventPayloads, VisitEventType } from "../../src/domain/events";
import type {
  AutomatedOutcome,
  CompletionReason,
  DeliveryPolicy,
  LiveOutcomeProposal,
  ResidentAutomationSettings,
  ResidentProfile,
  Speaker,
  TranscriptEntry,
  VisitClassification,
  VisitSession,
  VisitSummary,
} from "../../src/domain/visit";
import type { SqliteStore } from "../adapters/sqliteStore";
import { type AppliedLiveOutcome, applyLiveOutcomePolicy } from "./liveOutcomePolicy";
import type { IssuedLiveToken, LiveTokenIssuer } from "./liveTokenService";

export class LiveVisitServiceError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode: number,
  ) {
    super(message);
  }
}

export interface LiveVisitServiceOptions {
  store: SqliteStore;
  tokenIssuer: LiveTokenIssuer;
  retentionDays: number;
  childSafetyMode: boolean;
  now?: () => Date;
  idFactory?: () => string;
  visitTimeoutMs?: number;
}

type EventSubscriber = (event: VisitEvent) => void;
type SessionTimer = ReturnType<typeof setTimeout>;

const terminal = (session: VisitSession): boolean =>
  session.status === "completed" || session.status === "failed";

const fallbackClassification = (reason: string): VisitClassification => ({
  category: "unknown",
  risk: "unknown",
  confidence: 0,
  reason,
  visitorName: "来訪者",
  purpose: "用件不明",
});

export class LiveVisitService {
  private readonly now: () => Date;
  private readonly idFactory: () => string;
  private readonly visitTimeoutMs: number;
  private readonly subscribers = new Set<EventSubscriber>();
  private readonly sessionTimers = new Map<string, SessionTimer>();

  constructor(private readonly options: LiveVisitServiceOptions) {
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory ?? randomUUID;
    this.visitTimeoutMs = options.visitTimeoutMs ?? 90_000;
    this.recoverActiveVisits();
  }

  configured(): boolean {
    return this.options.tokenIssuer.configured();
  }

  subscribe(subscriber: EventSubscriber): () => void {
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  async startVisit(): Promise<{ session: VisitSession; live: IssuedLiveToken }> {
    this.options.store.deleteExpired(this.now());
    let live: IssuedLiveToken;
    try {
      live = await this.options.tokenIssuer.issue({
        settings: this.getResidentSettings(),
        profile: this.getResidentProfile(),
        childSafetyMode: this.options.childSafetyMode,
      });
    } catch (error) {
      throw new LiveVisitServiceError(
        error instanceof Error ? error.message : "Gemini Live token could not be issued",
        "LIVE_UNAVAILABLE",
        503,
      );
    }
    const startedAt = this.timestamp();
    const session: VisitSession = {
      id: this.idFactory(),
      startedAt,
      deadlineAt: new Date(this.now().getTime() + this.visitTimeoutMs).toISOString(),
      status: "in_conversation",
      mode: "live",
      turnCount: 0,
      transcript: [],
      metrics: { firstAudio: [], completedTurn: [] },
    };
    this.save(session);
    this.emit(session.id, "visit.started", { mode: "live" });
    this.emit(session.id, "dialogue.started", { greeting: "はい。ご用件をお伺いします。" });
    this.scheduleTimeout(session);
    return { session, live };
  }

  markConnected(sessionId: string, model: string): VisitSession {
    const session = this.requireActiveSession(sessionId);
    this.emit(session.id, "live.connected", { model });
    return session;
  }

  recordTranscript(
    sessionId: string,
    speaker: Speaker,
    text: string,
  ): { session: VisitSession; entry?: TranscriptEntry } {
    const session = this.requireActiveSession(sessionId);
    const normalized = text.trim().slice(0, 1_000);
    if (!normalized) {
      throw new LiveVisitServiceError("Transcript text is required", "EMPTY_TRANSCRIPT", 400);
    }
    const previous = session.transcript.at(-1);
    if (previous?.speaker === speaker && previous.text === normalized) return { session };
    const entry = this.transcript(speaker, normalized);
    session.transcript.push(entry);
    if (speaker === "visitor") {
      session.turnCount = (session.turnCount ?? 0) + 1;
      session.pendingCompletionReason ??= completionReasonAfterVisitorTurn(
        normalized,
        session.turnCount,
      );
      this.emit(session.id, "utterance.received", { utterance: entry });
    } else {
      this.emit(session.id, "response.generated", { response: entry });
    }
    this.save(session);
    return { session, entry };
  }

  recordInterruption(sessionId: string): VisitSession {
    const session = this.requireActiveSession(sessionId);
    this.emit(session.id, "live.interrupted", {});
    return session;
  }

  proposeOutcome(
    sessionId: string,
    proposal: LiveOutcomeProposal,
  ): AppliedLiveOutcome & {
    session: VisitSession;
  } {
    const session = this.requireActiveSession(sessionId);
    if (session.pendingOutcome && session.pendingSummary) {
      return {
        outcome: session.pendingOutcome,
        summary: session.pendingSummary,
        session,
      };
    }
    const applied = applyLiveOutcomePolicy(proposal, this.getResidentSettings().deliveryPolicy);
    session.classification = applied.summary;
    session.pendingOutcome = applied.outcome;
    session.pendingSummary = applied.summary;
    this.save(session);
    this.emit(session.id, "purpose.classified", { classification: applied.summary });
    return { ...applied, session };
  }

  completePlayback(
    sessionId: string,
    reason: CompletionReason = "conversation_complete",
    responseId?: string,
  ): VisitSession {
    const session = this.requireSession(sessionId);
    if (terminal(session)) return session;
    this.emit(session.id, "live.audio_completed", { ...(responseId ? { responseId } : {}) });
    this.finalize(session, reason);
    return session;
  }

  endVisit(sessionId: string, reason: "visitor_ended" | "inactivity"): VisitSession {
    const session = this.requireSession(sessionId);
    if (terminal(session)) return session;
    this.finalize(session, reason);
    return session;
  }

  failVisit(sessionId: string, reason: string): VisitSession {
    const session = this.requireSession(sessionId);
    if (terminal(session)) return session;
    session.failureReason = reason.slice(0, 500);
    session.lastError = "Live APIとの接続を終了しました。居住者へ内容を通知します。";
    const summary = this.fallbackSummary(session, "live_api_failure", reason, "接続を終了しました");
    this.finish(session, summary, "failed", "live_api_failure", "failed");
    return session;
  }

  getVisit(sessionId: string): VisitSession | undefined {
    return this.options.store.findVisit(sessionId);
  }

  listVisits(): VisitSession[] {
    this.options.store.deleteExpired(this.now());
    return this.options.store.listVisits();
  }

  getResidentVisit(sessionId: string): VisitSession | undefined {
    const session = this.getVisit(sessionId);
    return session && terminal(session) ? session : undefined;
  }

  listResidentVisits(): VisitSession[] {
    return this.listVisits().filter(terminal);
  }

  getResidentSettings(): ResidentAutomationSettings {
    return this.options.store.getResidentSettings();
  }

  updateResidentSettings(deliveryPolicy: DeliveryPolicy): ResidentAutomationSettings {
    const settings = {
      deliveryPolicy,
      updatedAt: this.timestamp(),
    } satisfies ResidentAutomationSettings;
    this.options.store.saveResidentSettings(settings);
    return settings;
  }

  getResidentProfile(): ResidentProfile {
    return this.options.store.getResidentProfile();
  }

  updateResidentProfile(householdName: string, residentNames: string[]): ResidentProfile {
    const profile = {
      householdName,
      residentNames,
      updatedAt: this.timestamp(),
    } satisfies ResidentProfile;
    this.options.store.saveResidentProfile(profile);
    return profile;
  }

  listEvents(sessionId?: string): VisitEvent[] {
    return this.options.store.listEvents(sessionId);
  }

  close(): void {
    for (const timer of this.sessionTimers.values()) clearTimeout(timer);
    this.sessionTimers.clear();
  }

  private finalize(session: VisitSession, reason: CompletionReason): void {
    const outcome = session.pendingOutcome ?? "ended";
    const latestAi = [...session.transcript].reverse().find((entry) => entry.speaker === "ai");
    const summary = session.pendingSummary
      ? { ...session.pendingSummary, automatedOutcome: outcome, completionReason: reason }
      : this.fallbackSummary(
          session,
          reason,
          "構造化された最終判定がないまま終了しました",
          latestAi?.text ?? "会話を終了しました",
        );
    this.finish(session, summary, outcome, reason, "completed");
  }

  private finish(
    session: VisitSession,
    summary: VisitSummary,
    outcome: AutomatedOutcome,
    completionReason: CompletionReason,
    status: "completed" | "failed",
  ): void {
    if (terminal(session)) return;
    this.cancelTimeout(session.id);
    session.summary = { ...summary, automatedOutcome: outcome, completionReason };
    session.classification = session.summary;
    session.automatedOutcome = outcome;
    session.status = status;
    session.endedAt = this.timestamp();
    delete session.pendingOutcome;
    delete session.pendingSummary;
    delete session.pendingCompletionReason;
    this.save(session);
    this.emit(session.id, "summary.generated", { summary: session.summary });
    if (status === "failed") {
      this.emit(session.id, "visit.failed", {
        reason: session.failureReason ?? "Live API failure",
      });
    }
    this.emit(session.id, "visit.ended", { outcome });
    if (!this.listEvents(session.id).some((event) => event.type === "notification.requested")) {
      this.emit(session.id, "notification.requested", { summary: session.summary });
    }
  }

  private fallbackSummary(
    session: VisitSession,
    completionReason: CompletionReason,
    reason: string,
    aiResponse: string,
  ): VisitSummary {
    const classification = session.classification ?? fallbackClassification(reason);
    const visitorText = session.transcript
      .filter((entry) => entry.speaker === "visitor")
      .map((entry) => entry.text)
      .join(" ");
    return {
      ...classification,
      requestedAction: visitorText || "取得できませんでした",
      aiResponse,
      nextAction: "居住者が会話内容を確認する",
      automatedOutcome: completionReason === "live_api_failure" ? "failed" : "ended",
      completionReason,
      voiceResponseStatus: "generated",
    };
  }

  private recoverActiveVisits(): void {
    for (const session of this.options.store.listVisits()) {
      if (session.status !== "in_conversation") continue;
      if (this.deadlineReached(session)) this.finalize(session, "recovered_after_restart");
      else this.scheduleTimeout(session);
    }
  }

  private scheduleTimeout(session: VisitSession): void {
    this.cancelTimeout(session.id);
    const deadline = new Date(
      session.deadlineAt ?? this.now().getTime() + this.visitTimeoutMs,
    ).getTime();
    const timer = setTimeout(
      () => {
        const current = this.getVisit(session.id);
        if (current && !terminal(current)) this.finalize(current, "timeout");
      },
      Math.max(0, deadline - this.now().getTime()),
    );
    timer.unref?.();
    this.sessionTimers.set(session.id, timer);
  }

  private cancelTimeout(sessionId: string): void {
    const timer = this.sessionTimers.get(sessionId);
    if (timer) clearTimeout(timer);
    this.sessionTimers.delete(sessionId);
  }

  private deadlineReached(session: VisitSession): boolean {
    return this.now().getTime() >= new Date(session.deadlineAt ?? 0).getTime();
  }

  private requireActiveSession(sessionId: string): VisitSession {
    const session = this.requireSession(sessionId);
    if (session.status !== "in_conversation") {
      throw new LiveVisitServiceError("Visit is no longer active", "INVALID_SESSION_STATE", 409);
    }
    return session;
  }

  private requireSession(sessionId: string): VisitSession {
    const session = this.options.store.findVisit(sessionId);
    if (!session) throw new LiveVisitServiceError("Visit not found", "VISIT_NOT_FOUND", 404);
    return session;
  }

  private save(session: VisitSession): void {
    this.options.store.saveVisit(session, this.options.retentionDays);
  }

  private emit<T extends VisitEventType>(
    sessionId: string,
    type: T,
    payload: VisitEventPayloads[T],
  ): void {
    const event = {
      id: this.idFactory(),
      type,
      sessionId,
      occurredAt: this.timestamp(),
      payload,
    } as unknown as VisitEvent;
    this.options.store.saveEvent(event);
    for (const subscriber of this.subscribers) subscriber(event);
  }

  private transcript(speaker: Speaker, text: string): TranscriptEntry {
    return { id: this.idFactory(), speaker, text, createdAt: this.timestamp() };
  }

  private timestamp(): string {
    return this.now().toISOString();
  }
}
