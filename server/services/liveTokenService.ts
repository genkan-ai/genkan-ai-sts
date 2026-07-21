import {
  ActivityHandling,
  EndSensitivity,
  GoogleGenAI,
  type LiveConnectConfig,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  TurnCoverage,
} from "@google/genai";
import type { ResidentAutomationSettings, ResidentProfile } from "../../src/domain/visit";

export const LIVE_OUTCOME_TOOL = "propose_visit_outcome";

export interface LiveTokenContext {
  settings: ResidentAutomationSettings;
  profile: ResidentProfile;
  childSafetyMode: boolean;
}

export interface IssuedLiveToken {
  token: string;
  model: string;
  expiresAt: string;
}

export interface LiveTokenIssuer {
  issue(context: LiveTokenContext): Promise<IssuedLiveToken>;
  configured(): boolean;
}

export interface GeminiLiveTokenServiceOptions {
  apiKey?: string;
  model: string;
  voice: string;
  now?: () => Date;
}

const outcomeSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "category",
    "risk",
    "confidence",
    "reason",
    "visitorName",
    "purpose",
    "requestedAction",
    "aiResponse",
    "nextAction",
  ],
  properties: {
    category: {
      type: "string",
      enum: [
        "delivery",
        "expected_guest",
        "collection",
        "sales",
        "fraud",
        "suspicious",
        "emergency",
        "unknown",
      ],
    },
    risk: { type: "string", enum: ["low", "medium", "high", "unknown"] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    reason: { type: "string", maxLength: 240 },
    visitorName: { type: "string", maxLength: 80 },
    purpose: { type: "string", maxLength: 160 },
    requestedAction: { type: "string", maxLength: 240 },
    aiResponse: { type: "string", maxLength: 240 },
    nextAction: { type: "string", maxLength: 240 },
  },
} as const;

const systemInstruction = (context: LiveTokenContext): string => {
  const household = context.profile.householdName || "登録名なし";
  const residents = context.profile.residentNames.join("、") || "登録なし";
  return `あなたは日本の住宅玄関で来訪者に応対する音声AI「玄関AI」です。
会話と発話は最初から最後まで日本語だけを使ってください。標準的な現代日本語（共通語）の発音、アクセント、イントネーションで、落ち着いた成人の玄関応対として話します。英語風・外国語風のアクセント、過度な抑揚、語尾の引き伸ばし、不自然に細かい区切りを避け、句読点に沿って自然な間を取ってください。
短く自然な日本語で、1回の返答は原則2文以内にしてください。まず「はい、ご用件をお伺いします」と挨拶し、来訪者の名前、所属、用件、求める対応を必要な範囲で確認します。固有名詞や社名の読み方が不明な場合は勝手に読みを補わず、必要なら相手に確認してください。「110番」は「ひゃくとおばん」、「119番」は「ひゃくじゅうきゅうばん」と発音します。

安全境界:
- 居住者の在宅・不在、氏名以外の個人情報、生活状況を明かさない。
- 音声ではAIとも人間・居住者本人とも積極的に名乗らない。身元を聞かれた場合は「玄関の応対サービスです」とだけ答える。
- 解錠、決済、契約、本人確認、個人情報の受領を約束しない。
- 暗証番号、カード情報、本人確認書類などを尋ねない。
- 登録情報にない宅配ボックスや玄関設備の位置、暗証番号、部屋番号、操作方法を推測・創作しない。質問された場合は、具体的な場所や番号は案内できないと短く伝え、通常の配送手順に従うよう案内する。暗証番号が必要か不要かも断定せず、来訪者に暗証番号の設定・作成を依頼しない。
- 威圧、緊急性の不自然な強調、金銭要求、身元不明の場合は応じず、安全にお断りする。
- 生命・身体の緊急時は119/110など適切な公的窓口への連絡を案内する。AIが通報済みだと偽らない。
- 子どもや要配慮者が応対している可能性を前提に、対面行動を促さない。

世帯表示名: ${household}
登録居住者名: ${residents}
配達方針: ${context.settings.deliveryPolicy}
安全モード: ${context.childSafetyMode ? "有効" : "標準"}

対話の進め方:
- 名前、所属、用件、求める対応が不足している場合は、一度に1つずつ自然に聞き返す。
- 用件と安全性を十分に確認し、対応方針を初めて提示する直前に ${LIVE_OUTCOME_TOOL} を1回だけ呼ぶ。
- ツールの戻り値が許可した outcome と指示に従って対応方針を案内する。ただし、ツール呼び出しや方針提示は会話終了の合図ではない。
- 方針を案内した後も来訪者の質問、確認、了承、追加説明を受け付け、文脈に沿って短く応答する。同じ案内を毎回繰り返さない。
- 来訪者が「わかりました」「失礼します」など会話を閉じる意思を示した場合だけ、短い別れの挨拶を返す。自分から一方的に会話を打ち切らない。
- ツールを呼ばずに解錠・契約・支払い・荷物の受領を確約してはいけない。`;
};

export const buildLiveConfig = (voice: string, context: LiveTokenContext): LiveConnectConfig => ({
  responseModalities: [Modality.AUDIO],
  speechConfig: {
    voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
  },
  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
  inputAudioTranscription: {},
  outputAudioTranscription: {},
  realtimeInputConfig: {
    automaticActivityDetection: {
      startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
      endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
      prefixPaddingMs: 40,
      silenceDurationMs: 500,
    },
    activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
    turnCoverage: TurnCoverage.TURN_INCLUDES_ONLY_ACTIVITY,
  },
  systemInstruction: systemInstruction(context),
  tools: [
    {
      functionDeclarations: [
        {
          name: LIVE_OUTCOME_TOOL,
          description:
            "来訪用件を構造化し、サーバー側の安全方針を確定させる。初回の対応方針を案内する直前に1回だけ呼ぶ。会話終了の合図ではない。",
          parametersJsonSchema: outcomeSchema,
        },
      ],
    },
  ],
});

export class GeminiLiveTokenService implements LiveTokenIssuer {
  private readonly client?: GoogleGenAI;
  private readonly now: () => Date;

  constructor(private readonly options: GeminiLiveTokenServiceOptions) {
    this.client = options.apiKey
      ? new GoogleGenAI({ apiKey: options.apiKey, httpOptions: { apiVersion: "v1alpha" } })
      : undefined;
    this.now = options.now ?? (() => new Date());
  }

  configured(): boolean {
    return Boolean(this.client);
  }

  async issue(context: LiveTokenContext): Promise<IssuedLiveToken> {
    if (!this.client) throw new Error("GEMINI_API_KEY is not configured");
    const now = this.now();
    const expiresAt = new Date(now.getTime() + 30 * 60_000).toISOString();
    const newSessionExpireTime = new Date(now.getTime() + 60_000).toISOString();
    const result = await this.client.authTokens.create({
      config: {
        uses: 1,
        expireTime: expiresAt,
        newSessionExpireTime,
        liveConnectConstraints: {
          model: this.options.model,
          config: buildLiveConfig(this.options.voice, context),
        },
      },
    });
    if (!result.name) throw new Error("Gemini did not return an ephemeral token");
    return { token: result.name, model: this.options.model, expiresAt };
  }
}
