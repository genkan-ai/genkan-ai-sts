import {
  AudioWaveform,
  BellRing,
  LoaderCircle,
  LockKeyhole,
  MessageSquareText,
  Mic,
  PhoneOff,
  Radio,
  Send,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { BrandMark } from "../components/BrandMark";
import { StatusDot } from "../components/StatusDot";
import type { VisitMutationResponse } from "../domain/api";
import type { VisitEndReason, VisitSession } from "../domain/visit";
import { Transcript } from "./Transcript";
import type { LivePhase } from "./useGeminiLiveVisit";

interface VisitorIntercomProps {
  session?: VisitSession;
  onStart: () => undefined | Promise<VisitMutationResponse | undefined>;
  onSend: (message: string) => undefined | Promise<VisitMutationResponse | undefined>;
  onEnd: (reason?: VisitEndReason) => undefined | Promise<VisitMutationResponse | undefined>;
  livePhase?: LivePhase;
  apiError?: string;
}

const examples = [
  "山田運輸です。荷物のお届けに来ました。",
  "点検料金の集金に来ました。",
  "キャンペーンのご案内です。",
];

const phaseLabels: Record<LivePhase, string> = {
  idle: "待機中",
  connecting: "Gemini Liveへ接続中",
  listening: "お話しください",
  speaking: "AIが応答中",
  interrupted: "割り込みを検出",
  ending: "会話を終了中",
  error: "接続エラー",
};

export const VisitorIntercom = ({
  session,
  onStart,
  onSend,
  onEnd,
  livePhase = "idle",
  apiError,
}: VisitorIntercomProps) => {
  const [message, setMessage] = useState("");
  const isActive = session?.status === "in_conversation";
  const isFinished = session?.status === "completed" || session?.status === "failed";
  const busy = livePhase === "connecting" || livePhase === "ending";

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = message.trim();
    if (!text) return;
    void Promise.resolve(onSend(text));
    setMessage("");
  };

  return (
    <main className="visitor-page">
      <header className="visitor-header">
        <BrandMark />
        <div>
          <h1>玄関AI</h1>
          <p>Gemini Liveが自然な音声でご用件を伺います</p>
        </div>
      </header>

      {!session || isFinished ? (
        <section className="visitor-call-card" aria-labelledby="visitor-start-title">
          <BellRing size={46} strokeWidth={1.8} aria-hidden="true" />
          <h2 id="visitor-start-title">
            {isFinished ? "会話が終了しました" : "訪問をお知らせください"}
          </h2>
          <p>
            {isFinished
              ? "会話の要約を居住者へ通知しました。"
              : "居住者の在宅状況を明かさず、AIが安全にご用件を伺います。"}
          </p>
          {session?.transcript.length ? <Transcript entries={session.transcript} compact /> : null}
          <button
            className="button button--primary button--large"
            type="button"
            disabled={busy}
            onClick={() => void onStart()}
          >
            {busy ? (
              <LoaderCircle className="voice-stage__spinner" size={22} />
            ) : (
              <BellRing size={22} />
            )}
            {isFinished ? "新しい呼び出し" : "呼び出す"}
          </button>
          <span className="privacy-note">
            <LockKeyhole size={15} aria-hidden="true" />
            音声は保存されません。文字起こしと判定結果のみ保存します
          </span>
        </section>
      ) : (
        <>
          <section className="visitor-session" aria-labelledby="visitor-session-title">
            <div className="visitor-session__status">
              <span>
                <StatusDot tone={isActive ? "safe" : "live"} />
                通話中
              </span>
              <span className="visitor-session__mode">
                <Radio size={15} /> Gemini Live STS
              </span>
            </div>
            <div className="visitor-session__lead">
              <MessageSquareText size={26} aria-hidden="true" />
              <div>
                <h2 id="visitor-session-title">ご用件をお話しください</h2>
                <p>AIの応答中でも、そのまま話し始めると割り込めます。</p>
              </div>
            </div>
            <div className={`voice-stage voice-stage--${livePhase}`} aria-live="polite">
              <span className="voice-stage__icon" aria-hidden="true">
                {busy ? (
                  <LoaderCircle className="voice-stage__spinner" size={28} />
                ) : livePhase === "speaking" ? (
                  <AudioWaveform size={30} />
                ) : (
                  <Mic size={28} />
                )}
              </span>
              <div>
                <strong>{phaseLabels[livePhase]}</strong>
                <span>バージイン対応 · AI応答後、発話が10秒ない場合は自動で会話を終了します</span>
              </div>
            </div>
            {(apiError || session.lastError) && (
              <p className="voice-error" role="status">
                {apiError ?? session.lastError}
              </p>
            )}
            <Transcript entries={session.transcript} compact />
          </section>

          <section className="visitor-input-panel" aria-label="テキスト代替入力">
            <form onSubmit={submit}>
              <label htmlFor="visitor-message">テキストで入力（マイクが使えない場合）</label>
              <div className="visitor-input-panel__row">
                <input
                  id="visitor-message"
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="例：荷物のお届けに来ました"
                />
                <button className="button button--primary" type="submit" disabled={!message.trim()}>
                  <Send size={18} aria-hidden="true" />
                  送信
                </button>
              </div>
            </form>
            <fieldset className="example-actions">
              <legend className="visually-hidden">入力例</legend>
              {examples.map((example) => (
                <button type="button" key={example} onClick={() => setMessage(example)}>
                  {example}
                </button>
              ))}
            </fieldset>
          </section>

          <button
            className="button button--danger-outline visitor-end"
            type="button"
            disabled={busy}
            onClick={() => void onEnd("visitor_ended")}
          >
            <PhoneOff size={19} aria-hidden="true" />
            会話を終了
          </button>
        </>
      )}
    </main>
  );
};
