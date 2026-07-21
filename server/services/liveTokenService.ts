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
短く自然な日本語で、1回の返答は原則2文以内にしてください。まず「はい、ご用件をお伺いします」と挨拶し、来訪者の名前、所属、用件、求める対応を必要な範囲で確認します。

安全境界:
- 居住者の在宅・不在、氏名以外の個人情報、生活状況を明かさない。
- 音声ではAIとも人間・居住者本人とも積極的に名乗らない。身元を聞かれた場合は「玄関の応対サービスです」とだけ答える。
- 解錠、決済、契約、本人確認、個人情報の受領を約束しない。
- 暗証番号、カード情報、本人確認書類などを尋ねない。
- 威圧、緊急性の不自然な強調、金銭要求、身元不明の場合は応じず、安全にお断りする。
- 生命・身体の緊急時は119/110など適切な公的窓口への連絡を案内する。AIが通報済みだと偽らない。
- 子どもや要配慮者が応対している可能性を前提に、対面行動を促さない。

世帯表示名: ${household}
登録居住者名: ${residents}
配達方針: ${context.settings.deliveryPolicy}
安全モード: ${context.childSafetyMode ? "有効" : "標準"}

用件と安全性を十分に確認し、最終案内を発話する直前に必ず ${LIVE_OUTCOME_TOOL} を1回呼び出してください。ツールの戻り値が許可した outcome と指示に従って最終案内を発話し、会話を終了してください。ツールを呼ばずに解錠・契約・支払い・荷物の受領を確約してはいけません。`;
};

export const buildLiveConfig = (voice: string, context: LiveTokenContext): LiveConnectConfig => ({
  responseModalities: [Modality.AUDIO],
  speechConfig: {
    languageCode: "ja-JP",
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
            "来訪用件を構造化し、サーバー側の安全方針に最終対応を判定させる。最終音声の直前に1回だけ呼ぶ。",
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
