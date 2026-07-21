import type { FunctionCall, LiveServerMessage } from "@google/genai";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, visitApi } from "../application/apiClient";
import type { VisitMutationResponse } from "../domain/api";
import {
  completionReasonAfterVisitorTurn,
  LIVE_INACTIVITY_MS,
} from "../domain/conversationLifecycle";
import type {
  CompletionReason,
  LiveOutcomeProposal,
  VisitEndReason,
  VisitSession,
} from "../domain/visit";
import { GeminiLiveClient } from "../live/GeminiLiveClient";
import { MicrophonePcmStream } from "../live/MicrophonePcmStream";
import { PcmPlaybackQueue } from "../live/PcmPlaybackQueue";

export type LivePhase =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "interrupted"
  | "ending"
  | "error";

interface LiveVisitState {
  activeSession?: VisitSession;
  history: VisitSession[];
  loading: boolean;
  phase: LivePhase;
  error?: string;
}

type PlaybackCompletionReason = Extract<CompletionReason, "visitor_ended" | "max_turns">;

const mergeTranscription = (current: string, next: string): string => {
  if (!current) return next;
  if (next.startsWith(current)) return next;
  if (current.endsWith(next)) return current;
  return `${current}${next}`;
};

const messageForError = (error: unknown): string => {
  if (error instanceof ApiClientError && error.code === "LIVE_UNAVAILABLE") {
    return "Gemini Live APIを開始できません。サーバー設定を確認してください。";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "マイクの利用が許可されていません。ブラウザ設定から許可してください。";
  }
  return error instanceof Error ? error.message : "音声セッションを開始できませんでした。";
};

const asProposal = (args: Record<string, unknown> | undefined): LiveOutcomeProposal | undefined => {
  if (!args) return;
  const requiredStrings = [
    "category",
    "risk",
    "reason",
    "visitorName",
    "purpose",
    "requestedAction",
    "aiResponse",
    "nextAction",
  ] as const;
  if (
    requiredStrings.some((key) => typeof args[key] !== "string") ||
    typeof args.confidence !== "number"
  )
    return;
  return args as unknown as LiveOutcomeProposal;
};

export const useGeminiLiveVisit = () => {
  const [state, setState] = useState<LiveVisitState>({
    history: [],
    loading: true,
    phase: "idle",
  });
  const sessionId = useRef<string | undefined>(undefined);
  const client = useRef<GeminiLiveClient | undefined>(undefined);
  const microphone = useRef<MicrophonePcmStream | undefined>(undefined);
  const playback = useRef<PcmPlaybackQueue | undefined>(undefined);
  const inputTranscript = useRef("");
  const outputTranscript = useRef("");
  const visitorTurnCount = useRef(0);
  const completionRequested = useRef<PlaybackCompletionReason | undefined>(undefined);
  const ending = useRef(false);
  const inactivityTimer = useRef<number | undefined>(undefined);
  const manualEndTimer = useRef<number | undefined>(undefined);
  const activityGeneration = useRef(0);
  const visitorTurnCounted = useRef(false);
  const manualEndRequested = useRef(false);

  const clearInactivityTimer = useCallback(() => {
    activityGeneration.current += 1;
    if (inactivityTimer.current !== undefined) window.clearTimeout(inactivityTimer.current);
    inactivityTimer.current = undefined;
  }, []);

  const clearManualEndTimer = useCallback(() => {
    if (manualEndTimer.current !== undefined) window.clearTimeout(manualEndTimer.current);
    manualEndTimer.current = undefined;
  }, []);

  const cleanup = useCallback(async () => {
    clearInactivityTimer();
    clearManualEndTimer();
    client.current?.close();
    client.current = undefined;
    await microphone.current?.stop();
    microphone.current = undefined;
    await playback.current?.close();
    playback.current = undefined;
  }, [clearInactivityTimer, clearManualEndTimer]);

  const apply = useCallback((result: VisitMutationResponse) => {
    visitorTurnCount.current = Math.max(visitorTurnCount.current, result.session.turnCount ?? 0);
    completionRequested.current ??= result.session.pendingCompletionReason;
    setState((current) => ({
      ...current,
      activeSession: result.session,
      history: [
        result.session,
        ...current.history.filter((visit) => visit.id !== result.session.id),
      ],
      error: undefined,
    }));
    return result;
  }, []);

  const refresh = useCallback(async () => {
    try {
      const { visits } = await visitApi.list();
      const active = sessionId.current
        ? visits.find((visit) => visit.id === sessionId.current)
        : undefined;
      setState((current) => ({
        ...current,
        activeSession: active,
        history: visits,
        loading: false,
      }));
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: messageForError(error) }));
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => void cleanup();
  }, [cleanup, refresh]);

  const flushTranscript = useCallback(
    async (speaker: "visitor" | "ai"): Promise<VisitMutationResponse | undefined> => {
      const id = sessionId.current;
      const ref = speaker === "visitor" ? inputTranscript : outputTranscript;
      const text = ref.current.trim();
      ref.current = "";
      if (!id || !text) return;
      return apply(await visitApi.transcript(id, { speaker, text }));
    },
    [apply],
  );

  const finalizeAfterPlayback = useCallback(
    async (reason: PlaybackCompletionReason) => {
      const id = sessionId.current;
      if (!id || ending.current) return;
      ending.current = true;
      clearInactivityTimer();
      clearManualEndTimer();
      setState((current) => ({ ...current, phase: "ending" }));
      await playback.current?.whenIdle();
      await flushTranscript("ai");
      const result = await visitApi.playbackComplete(id, { reason });
      apply(result);
      await cleanup();
      setState((current) => ({ ...current, phase: "idle" }));
    },
    [apply, cleanup, clearInactivityTimer, clearManualEndTimer, flushTranscript],
  );

  const endForInactivity = useCallback(async () => {
    const id = sessionId.current;
    if (!id || ending.current) return;
    ending.current = true;
    clearInactivityTimer();
    setState((current) => ({ ...current, phase: "ending" }));
    await flushTranscript("ai");
    const result = await visitApi.end(id, "inactivity");
    apply(result);
    await cleanup();
    setState((current) => ({ ...current, phase: "idle" }));
  }, [apply, cleanup, clearInactivityTimer, flushTranscript]);

  const noteLocalVoiceActivity = useCallback(() => {
    if (inactivityTimer.current === undefined) return;
    window.clearTimeout(inactivityTimer.current);
    inactivityTimer.current = window.setTimeout(() => {
      void endForInactivity();
    }, LIVE_INACTIVITY_MS);
  }, [endForInactivity]);

  const scheduleInactivityEnd = useCallback(() => {
    clearInactivityTimer();
    const generation = activityGeneration.current;
    void (playback.current?.whenIdle() ?? Promise.resolve()).then(() => {
      if (generation !== activityGeneration.current || ending.current) return;
      if (completionRequested.current) {
        void finalizeAfterPlayback(completionRequested.current);
        return;
      }
      setState((current) => ({ ...current, phase: "listening" }));
      inactivityTimer.current = window.setTimeout(() => {
        void endForInactivity();
      }, LIVE_INACTIVITY_MS);
    });
  }, [clearInactivityTimer, endForInactivity, finalizeAfterPlayback]);

  const noteVisitorTurn = useCallback(
    (text: string) => {
      if (!text.trim() || visitorTurnCounted.current) return;
      visitorTurnCounted.current = true;
      clearInactivityTimer();
      visitorTurnCount.current += 1;
      completionRequested.current ??= completionReasonAfterVisitorTurn(
        text,
        visitorTurnCount.current,
      );
    },
    [clearInactivityTimer],
  );

  const handleToolCall = useCallback(
    async (call: FunctionCall) => {
      const id = sessionId.current;
      const proposal = asProposal(call.args);
      if (!id || call.name !== "propose_visit_outcome" || !proposal) {
        client.current?.sendToolResponse(call.id, call.name ?? "unknown", {
          accepted: false,
          error: "Invalid outcome proposal",
        });
        return;
      }
      try {
        const result = await visitApi.outcome(id, { proposal });
        apply(result);
        client.current?.sendToolResponse(call.id, call.name, {
          accepted: true,
          outcome: result.outcome,
          policy: result.summary.appliedDeliveryPolicy ?? "safety_default",
          instruction: result.summary.nextAction,
          continueConversation: true,
        });
      } catch (error) {
        client.current?.sendToolResponse(call.id, call.name, {
          accepted: false,
          error: messageForError(error),
        });
      }
    },
    [apply],
  );

  const handleMessage = useCallback(
    (message: LiveServerMessage) => {
      const content = message.serverContent;
      if (content?.interrupted) {
        clearInactivityTimer();
        playback.current?.clear();
        setState((current) => ({ ...current, phase: "interrupted" }));
        if (sessionId.current) void visitApi.interrupted(sessionId.current).then(apply);
      }
      if (message.data) {
        clearInactivityTimer();
        playback.current?.enqueueBase64(message.data);
        setState((current) => ({ ...current, phase: "speaking" }));
      }
      const input = content?.inputTranscription;
      if (input?.text) {
        clearInactivityTimer();
        inputTranscript.current = mergeTranscription(inputTranscript.current, input.text);
      }
      if (input?.finished) {
        noteVisitorTurn(inputTranscript.current);
        void flushTranscript("visitor");
      }
      const output = content?.outputTranscription;
      if (output?.text)
        outputTranscript.current = mergeTranscription(outputTranscript.current, output.text);
      if (output?.finished) void flushTranscript("ai");
      for (const call of message.toolCall?.functionCalls ?? []) void handleToolCall(call);
      if (content?.turnComplete) {
        visitorTurnCounted.current = false;
        void flushTranscript("ai").finally(scheduleInactivityEnd);
      }
    },
    [
      apply,
      clearInactivityTimer,
      flushTranscript,
      handleToolCall,
      noteVisitorTurn,
      scheduleInactivityEnd,
    ],
  );

  const startVisit = useCallback(async () => {
    setState((current) => ({ ...current, phase: "connecting", error: undefined }));
    clearInactivityTimer();
    ending.current = false;
    completionRequested.current = undefined;
    visitorTurnCount.current = 0;
    visitorTurnCounted.current = false;
    manualEndRequested.current = false;
    inputTranscript.current = "";
    outputTranscript.current = "";
    try {
      const audioContext = new AudioContext({ sampleRate: 24_000 });
      playback.current = new PcmPlaybackQueue(audioContext, 24_000);
      await playback.current.resume();
      const result = await visitApi.start();
      sessionId.current = result.session.id;
      apply(result);
      client.current = new GeminiLiveClient({
        onOpen: () => setState((current) => ({ ...current, phase: "listening" })),
        onMessage: handleMessage,
        onError: (reason) => {
          ending.current = true;
          setState((current) => ({ ...current, phase: "error", error: reason }));
          if (sessionId.current) void visitApi.fail(sessionId.current, reason).then(apply);
          void cleanup();
        },
        onClose: () => {
          if (!ending.current) setState((current) => ({ ...current, phase: "error" }));
        },
      });
      microphone.current = new MicrophonePcmStream(
        (base64) => client.current?.sendAudio(base64),
        noteLocalVoiceActivity,
      );
      await client.current.connect(result.live.token, result.live.model);
      await visitApi.connected(result.session.id, result.live.model);
      await microphone.current.start();
      client.current.begin();
      return result;
    } catch (error) {
      const id = sessionId.current;
      await cleanup();
      if (id)
        await visitApi
          .fail(id, messageForError(error))
          .then(apply)
          .catch(() => undefined);
      setState((current) => ({ ...current, phase: "error", error: messageForError(error) }));
      throw error;
    }
  }, [apply, cleanup, clearInactivityTimer, handleMessage, noteLocalVoiceActivity]);

  const sendVisitorMessage = useCallback(
    async (text: string) => {
      const id = sessionId.current;
      if (!id) return;
      noteVisitorTurn(text);
      client.current?.sendText(text);
      const result = await visitApi.transcript(id, { speaker: "visitor", text });
      return apply(result);
    },
    [apply, noteVisitorTurn],
  );

  const endVisit = useCallback(
    async (reason: VisitEndReason = "visitor_ended") => {
      const id = sessionId.current;
      if (!id || ending.current || manualEndRequested.current) return;
      if (reason === "inactivity") {
        await endForInactivity();
        return;
      }

      clearInactivityTimer();
      manualEndRequested.current = true;
      completionRequested.current = "visitor_ended";
      setState((current) => ({ ...current, phase: "ending" }));
      await microphone.current?.stop();
      if (client.current) {
        client.current.sendText("失礼します。");
        manualEndTimer.current = window.setTimeout(() => {
          void finalizeAfterPlayback("visitor_ended");
        }, LIVE_INACTIVITY_MS);
        return;
      }

      const result = await visitApi.end(id, "visitor_ended");
      apply(result);
      await cleanup();
      setState((current) => ({ ...current, phase: "idle" }));
      return result;
    },
    [apply, cleanup, clearInactivityTimer, endForInactivity, finalizeAfterPlayback],
  );

  return {
    ...state,
    events: [],
    livePhase: state.phase,
    startVisit,
    sendVisitorMessage,
    endVisit,
    refresh,
  };
};
