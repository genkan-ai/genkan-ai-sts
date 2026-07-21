# Codex Handoff Pack: STS会話継続UXのTTS版同等化

Date: 2026-07-22  
Status: implementation and maker-side verification complete; independent acceptance required

## Outcome

Gemini Liveの方針判定を会話終了条件から分離した。初回の対応方針を案内した後も、来訪者の質問、確認、了承、追加説明を受け付け、TTS版と同じ終了境界で会話を閉じる。

## Changes made

- `propose_visit_outcome`成功後の即時`playback-complete`を廃止し、方針をセッション内の確定済み判断として保持する。
- 来訪者の終了発話、手動終了、AI応答後10秒の無発話、最大8ターン、既存の90秒期限を終了条件にした。
- 終了発話と最大ターンをサーバーにも保存し、最後のAI音声が再生し終わってから完了・通知する。
- 手動終了ではGeminiから短い別れの挨拶を返してから完了する。無発話終了では新しい音声を追加しない。
- マイクのRMS 0.02以上を発話開始として扱い、発話中に10秒タイマーが発火しないよう延長する。
- システム指示を、用件確認後も一方的に切らず、質問や了承へ短く自然に応答する設計へ変更した。
- 追加質問で設備情報を創作しないよう、未登録の位置、暗証番号、部屋番号、操作方法、および暗証番号の要否を断定しない制約を追加した。
- 来訪者画面へ10秒無発話終了の説明を追加し、要件・アーキテクチャ・READMEを更新した。

## Verification evidence

- `npm run check`: lint、typecheck、Vitest、production build passed。
- Lifecycle tests: 方針確定後の質問は継続、終了発話、最大8ターン、10秒、RMS 0.02を検証。
- Hook test: tool成功直後には完了APIを呼ばず、9,999 msでは継続し、10,000 msで`inactivity`終了することを検証。
- Real Gemini Live three-turn smoke:
  - greeting: `はい、ご用件をお伺いします。恐れ入りますが、お名前とご所属をお願いいたします。`
  - policy response後もserver statusは`in_conversation`。
  - equipment follow-up後もserver statusは`in_conversation`で、具体的な場所を案内しない応答を確認。
  - closing: `失礼いたします。`
  - tool call count 1、終了前`pendingCompletionReason=visitor_ended`、完了後`completionReason=visitor_ended`。
- Tailscale `:8443`の来訪者画面が読み込め、初期console error/warnは0件。

## Failures, skips, and risks

- ブラウザ自動操作ではマイク許可を受諾していないため、実マイクでの10秒無発話とバージインは未検証。実Gemini APIの対話は短命トークンで直接検証した。
- Geminiの文言は変動する。プロンプトで設備情報の創作を禁止したが、ネイティブ音声の全文を発話前にサーバー検査することはできない。
- RMS閾値はTTS版と同じ0.02。設置環境の環境音でタイマーが延長される可能性がある。
- Maker run自身では受け入れず、対象スマートフォンで独立した実音声確認が必要。

## Rollback

- 本変更コミットをrevertすると、tool結果後の最初の音声を最終音声として即時完了する旧STSライフサイクルへ戻る。
- DB schema migration、秘密情報、外部サービス設定の変更はない。

## Next decision

琉伊または独立検証者が外部端末で、配達方針提示後の質問、了承、10秒無発話、手動終了、AI発話への割り込みを確認し、TTS版同等UXとして受け入れるか判断する。

## Brain update candidates

- Business Brain: 既存GenkanAI事業の実装進捗候補。正本は本handoff、対象commit、実API証跡を参照し、stable layerへ直接転記しない。
- Codex Brain: Live APIのfunction/tool判定と会話終了を同一イベントにしないこと、ネイティブ音声のfollow-upでは未登録設備情報の創作防止を明示することを再利用可能な実装知見候補とする。
