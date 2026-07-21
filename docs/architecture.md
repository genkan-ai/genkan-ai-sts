# Gemini Live STS Architecture

## Runtime

```mermaid
flowchart LR
  V["Visitor browser\nMic 16 kHz PCM"] <-->|"Native audio WebSocket\nshort-lived token"| G["Gemini Live API\n24 kHz PCM"]
  V -->|"start, transcript, outcome, playback complete"| F["Fastify :8787"]
  F -->|"create constrained ephemeral token"| G
  F --> P["Safety policy"]
  F --> D["SQLite\ntext and events only"]
  D --> F -->|"completed visit SSE"| R["Resident browser"]
```

Vite `:4173`は`/api`をFastify `:8787`へproxyする。Geminiの長期APIキーはFastifyだけが読む。ブラウザは1回利用・開始猶予60秒・有効30分の短命トークンを受け取り、Geminiへ直接接続する。

## Live設定

- model: `GEMINI_LIVE_MODEL`（既定`gemini-3.1-flash-live-preview`）
- response modality: AUDIO
- input/output transcription: enabled
- audio input: signed little-endian PCM16、16 kHz、20 ms chunks
- audio output: signed little-endian PCM16、24 kHz
- automatic VAD: high start/end sensitivity、500 ms silence
- activity handling: start-of-activity interrupts
- thinking: low
- tool: `propose_visit_outcome`

短命トークン作成時にモデル、system instruction、音声、VAD、文字起こし、toolを拘束する。ブラウザから別設定へ変更しない。

## Sequence

1. `POST /api/live/visits`で訪問を作成し、短命トークンを返す。
2. ブラウザがAudioContextとマイクを開始し、Gemini Liveへ直接接続する。
3. AudioWorkletのFloat32を16 kHzへ変換し、PCM16を20 ms単位で送る。
4. 受信した24 kHz PCM16をAudioBufferSourceNodeへ順次予約する。
5. `interrupted`受信時は予約済みSourceを停止し、再生キューを空にする。
6. 完成したinput/output transcriptionだけをFastifyへ送る。
7. Geminiのfunction callをFastifyへ転送し、安全ポリシーを適用した結果をtool responseとして返す。方針確定だけでは会話を終了しない。
8. 来訪者の質問、了承、追加説明を受け付け、同じ方針と文脈を保って会話を継続する。
9. 来訪者の終了発話、手動終了、AI応答後10秒の無発話、最大8ターン、90秒の期限を終了条件とする。
10. 終了音声がある場合は再生キューが空になってから`playback-complete`を送る。無発話終了は音声を追加せず`end`を送る。
11. Fastifyが訪問を完了し、要約を保存して居住者へ1回だけSSE通知する。

## API

- `POST /api/live/visits`
- `POST /api/live/visits/:id/connected`
- `POST /api/live/visits/:id/transcripts`
- `POST /api/live/visits/:id/outcomes`
- `POST /api/live/visits/:id/interrupted`
- `POST /api/live/visits/:id/playback-complete`
- `POST /api/live/visits/:id/end`
- `POST /api/live/visits/:id/fail`
- `GET /api/visits`, `GET /api/visits/:id`, `GET /api/events`
- `GET /api/resident/visits`, `/settings`, `/profile`, `/events`
- `GET /api/health`

## Persistence and privacy

SQLiteには訪問状態、完成した文字起こし、分類、要約、イベント、居住者設定を保存する。PCM、MediaStream、Geminiトークン、長期APIキーは保存しない。履歴の既定保持期間は7日。

## Verification boundary

自動テストはPCM変換、短命トークン設定、安全方針、訪問状態、通知重複防止、API契約、UIを検証する。実API、マイク、スピーカー、エコー、割り込み、モバイル表示はブラウザで別途確認する。実装runは自己受け入れしない。
