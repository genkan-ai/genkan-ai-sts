import type { FunctionCall, LiveServerMessage } from "@google/genai";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, visitApi } from "../application/apiClient";
import type { VisitMutationResponse } from "../domain/api";
import type { LiveOutcomeProposal, VisitEndReason, VisitSession } from "../domain/visit";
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
  const outcomeAccepted = useRef(false);
  const finalAudioSeen = useRef(false);
  const ending = useRef(false);

  const apply = useCallback((result: VisitMutationResponse) => {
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
    return () => {
      client.current?.close();
      void microphone.current?.stop();
      void playback.current?.close();
    };
  }, [refresh]);

  const flushTranscript = useCallback(
    async (speaker: "visitor" | "ai") => {
      const id = sessionId.current;
      const ref = speaker === "visitor" ? inputTranscript : outputTranscript;
      const text = ref.current.trim();
      ref.current = "";
      if (!id || !text) return;
      apply(await visitApi.transcript(id, { speaker, text }));
    },
    [apply],
  );

  const finishAfterPlayback = useCallback(async () => {
    const id = sessionId.current;
    if (!id || ending.current || !outcomeAccepted.current || !finalAudioSeen.current) return;
    ending.current = true;
    setState((current) => ({ ...current, phase: "ending" }));
    await playback.current?.whenIdle();
    await flushTranscript("ai");
    const result = await visitApi.playbackComplete(id, { reason: "conversation_complete" });
    apply(result);
    await microphone.current?.stop();
    client.current?.close();
    setState((current) => ({ ...current, phase: "idle" }));
  }, [apply, flushTranscript]);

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
        outcomeAccepted.current = true;
        client.current?.sendToolResponse(call.id, call.name, {
          accepted: true,
          outcome: result.outcome,
          policy: result.summary.appliedDeliveryPolicy ?? "safety_default",
          instruction: result.summary.nextAction,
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
        playback.current?.clear();
        setState((current) => ({ ...current, phase: "interrupted" }));
        if (sessionId.current) void visitApi.interrupted(sessionId.current).then(apply);
      }
      if (message.data) {
        playback.current?.enqueueBase64(message.data);
        if (outcomeAccepted.current) finalAudioSeen.current = true;
        setState((current) => ({ ...current, phase: "speaking" }));
      }
      const input = content?.inputTranscription;
      if (input?.text)
        inputTranscript.current = mergeTranscription(inputTranscript.current, input.text);
      if (input?.finished) void flushTranscript("visitor");
      const output = content?.outputTranscription;
      if (output?.text)
        outputTranscript.current = mergeTranscription(outputTranscript.current, output.text);
      if (output?.finished) void flushTranscript("ai");
      for (const call of message.toolCall?.functionCalls ?? []) void handleToolCall(call);
      if (content?.turnComplete) {
        if (outcomeAccepted.current) void finishAfterPlayback();
        else setState((current) => ({ ...current, phase: "listening" }));
      }
    },
    [apply, finishAfterPlayback, flushTranscript, handleToolCall],
  );

  const cleanup = useCallback(async () => {
    client.current?.close();
    client.current = undefined;
    await microphone.current?.stop();
    microphone.current = undefined;
    await playback.current?.close();
    playback.current = undefined;
  }, []);

  const startVisit = useCallback(async () => {
    setState((current) => ({ ...current, phase: "connecting", error: undefined }));
    ending.current = false;
    outcomeAccepted.current = false;
    finalAudioSeen.current = false;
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
      microphone.current = new MicrophonePcmStream((base64) => client.current?.sendAudio(base64));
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
  }, [apply, cleanup, handleMessage]);

  const sendVisitorMessage = useCallback(
    async (text: string) => {
      const id = sessionId.current;
      if (!id) return;
      client.current?.sendText(text);
      const result = await visitApi.transcript(id, { speaker: "visitor", text });
      return apply(result);
    },
    [apply],
  );

  const endVisit = useCallback(
    async (reason: VisitEndReason = "visitor_ended") => {
      const id = sessionId.current;
      if (!id) return;
      ending.current = true;
      setState((current) => ({ ...current, phase: "ending" }));
      const result = await visitApi.end(id, reason);
      apply(result);
      await cleanup();
      setState((current) => ({ ...current, phase: "idle" }));
      return result;
    },
    [apply, cleanup],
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
