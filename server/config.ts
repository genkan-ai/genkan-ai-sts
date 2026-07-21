import path from "node:path";

export interface AppConfig {
  host: string;
  port: number;
  databasePath: string;
  retentionDays: number;
  geminiApiKey?: string;
  geminiLiveModel: string;
  geminiLiveVoice: string;
  childSafetyMode: boolean;
}

const numberFromEnv = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): AppConfig => ({
  host: "127.0.0.1",
  port: numberFromEnv(env.API_PORT, 8787),
  databasePath: env.DATABASE_PATH ?? path.resolve(".data/genkan-ai.sqlite"),
  retentionDays: numberFromEnv(env.RETENTION_DAYS, 7),
  geminiApiKey: env.GEMINI_API_KEY,
  geminiLiveModel: env.GEMINI_LIVE_MODEL ?? "gemini-3.1-flash-live-preview",
  geminiLiveVoice: env.GEMINI_LIVE_VOICE ?? "Schedar",
  childSafetyMode: env.CHILD_SAFETY_MODE !== "false",
});
