import { SqliteStore } from "./adapters/sqliteStore";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { GeminiLiveTokenService } from "./services/liveTokenService";
import { LiveVisitService } from "./services/liveVisitService";

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch {
    // Optional local configuration file.
  }
}

const config = loadConfig();
const store = new SqliteStore(config.databasePath);
const tokenIssuer = new GeminiLiveTokenService({
  apiKey: config.geminiApiKey,
  model: config.geminiLiveModel,
  voice: config.geminiLiveVoice,
});
const visitService = new LiveVisitService({
  store,
  tokenIssuer,
  retentionDays: config.retentionDays,
  childSafetyMode: config.childSafetyMode,
});
const app = await createApp({ config, visitService, store, logger: true });
await app.listen({ host: config.host, port: config.port });
