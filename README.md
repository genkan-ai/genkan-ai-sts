# GenkanAI STS

GenkanAI STSは、Gemini Live APIのネイティブ音声入出力で来訪者に一次応対し、用件・リスク・対応結果を居住者へ通知するブラウザMVPです。

これは実験版です。実インターホン、カメラ、解錠、決済、契約、自動通報、本番公開は対象外です。Gemini Live APIと利用モデルはいずれもPreviewのため、API仕様・モデル名・料金・データ利用条件を検証時点で再確認してください。

## 仕組み

- 来訪者ブラウザからGemini Live APIへ直接WebSocket接続
- 入力: 16-bit PCM、16 kHz、20 ms単位
- 出力: 16-bit PCM、24 kHz。AI発話中の割り込み（barge-in）で再生キューを破棄
- Fastifyは1回限りの短命トークンだけを発行。長期APIキーはブラウザへ渡さない
- Geminiのfunction callをFastifyが検証し、配達設定と安全ポリシーを決定論的に適用
- 対応方針の確定後も質問・了承・追加説明を受け付け、10秒無発話または明示的な終了まで会話を継続
- 生音声は保存せず、完成した文字起こし・分類・要約・イベントだけをSQLiteへ7日間保存
- 居住者画面には完了済み訪問だけをSSE通知

## 必要環境

- Node.js 22.12以降
- 最新版Chrome（推奨）またはSafari
- Google AI Studioで作成したGemini APIキー
- マイク利用許可。スピーカー回り込みが強い環境ではヘッドセットを推奨

## セットアップ

```bash
npm install
cp .env.example .env.local
```

`.env.local`にAPIキーを設定します。

```dotenv
GEMINI_API_KEY=...
GEMINI_LIVE_MODEL=gemini-3.1-flash-live-preview
GEMINI_LIVE_VOICE=Schedar
```

`Schedar`は落ち着いた均一な話し方を狙う既定音声です。Gemini Liveのネイティブ音声モデルは言語コードを固定指定できないため、日本語の共通語、自然な間、避けるアクセントをシステム指示で制約しています。声質は`GEMINI_LIVE_VOICE`で差し替えられます。

起動:

```bash
npm run dev
```

- 来訪者: `http://127.0.0.1:4173/?view=visitor`
- 居住者: `http://127.0.0.1:4173/?view=resident`
- ヘルス: `http://127.0.0.1:4173/api/health`

Tailscale内の登録端末から試す場合:

```bash
npm run dev:tailnet
npm run serve:tailnet
```

## 安全境界

- 在宅状況、子どもの存在、連絡先、予定、家族構成、解錠方法を開示しない
- 解錠、決済、契約、荷物受領、本人確認、自動通報を実行・約束しない
- 配達方針は「配達・低リスク・信頼度0.8以上」の場合だけ適用
- 営業、集金、詐欺疑い、不審訪問はサーバー判定でお断りする
- 緊急時は来訪者自身へ110/119を案内し、通報済みとは伝えない
- Geminiの音声生成自体を発話前に完全検査することはできないため、本MVPは有人評価前提

## 検証

```bash
npm run check
```

自動テストは外部APIをスタブ化します。実APIの確認では、配達、営業・集金、緊急、割り込み、90秒タイムアウト、マイク拒否を別々に試してください。

## 文書

- [MVP要件](docs/mvp-requirements.md)
- [アーキテクチャ](docs/architecture.md)
- [UI仕様](docs/design/ui-spec.md)

## License

Copyright (c) 2026 Shion Oba, Rui Yokokura. All Rights Reserved. See [LICENSE](LICENSE).
