import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type {
  EndVisitRequest,
  HealthResponse,
  LiveOutcomeRequest,
  LiveOutcomeResponse,
  LivePlaybackCompleteRequest,
  LiveTranscriptRequest,
  LiveVisitStartResponse,
  ResidentProfileResponse,
  ResidentSettingsResponse,
  UpdateResidentProfileRequest,
  UpdateResidentSettingsRequest,
  VisitDetailResponse,
  VisitListResponse,
  VisitMutationResponse,
} from "../src/domain/api";
import {
  type CompletionReason,
  deliveryPolicies,
  RESIDENT_PROFILE_MAX_NAME_LENGTH,
  RESIDENT_PROFILE_MAX_RESIDENTS,
} from "../src/domain/visit";
import type { SqliteStore } from "./adapters/sqliteStore";
import type { AppConfig } from "./config";
import { LIVE_OUTCOME_TOOL } from "./services/liveTokenService";
import { type LiveVisitService, LiveVisitServiceError } from "./services/liveVisitService";

const containsControlCharacters = (value: string): boolean =>
  [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127;
  });

const normalizeResidentProfile = (
  body: UpdateResidentProfileRequest | undefined,
): UpdateResidentProfileRequest | undefined => {
  if (!body || typeof body.householdName !== "string" || !Array.isArray(body.residentNames)) return;
  const householdName = body.householdName.trim();
  if (
    householdName.length > RESIDENT_PROFILE_MAX_NAME_LENGTH ||
    containsControlCharacters(householdName)
  )
    return;
  if (
    body.residentNames.length > RESIDENT_PROFILE_MAX_RESIDENTS ||
    body.residentNames.some((name) => typeof name !== "string")
  )
    return;
  const residentNames = [...new Set(body.residentNames.map((name) => name.trim()))].filter(Boolean);
  if (
    residentNames.some(
      (name) => name.length > RESIDENT_PROFILE_MAX_NAME_LENGTH || containsControlCharacters(name),
    )
  )
    return;
  return { householdName, residentNames };
};

const writeEventStream = (
  request: FastifyRequest,
  reply: FastifyReply,
  subscribe: (write: (event: string, data: unknown) => void) => () => void,
): void => {
  reply.hijack();
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  let closed = false;
  let unsubscribe: () => void = () => undefined;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
  };
  const write = (event: string, data: unknown) => {
    if (!closed && !reply.raw.destroyed && !reply.raw.writableEnded) {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };
  reply.raw.on("error", cleanup);
  reply.raw.on("close", cleanup);
  request.raw.on("aborted", cleanup);
  write("connected", {});
  unsubscribe = subscribe(write);
  if (closed) unsubscribe();
};

export interface CreateAppOptions {
  config: AppConfig;
  visitService: LiveVisitService;
  store: SqliteStore;
  logger?: boolean;
}

export const createApp = async (options: CreateAppOptions): Promise<FastifyInstance> => {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 256 * 1024 });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof LiveVisitServiceError) {
      return reply.status(error.statusCode).send({ error: error.message, code: error.code });
    }
    app.log.error(error);
    return reply.status(500).send({ error: "Unexpected server error", code: "INTERNAL_ERROR" });
  });

  app.post("/api/live/visits", async (_request, reply) => {
    const result = await options.visitService.startVisit();
    return reply.status(201).send(result satisfies LiveVisitStartResponse);
  });

  app.post<{ Params: { id: string }; Body: { model?: string } }>(
    "/api/live/visits/:id/connected",
    async (request, reply) =>
      reply.send({
        session: options.visitService.markConnected(
          request.params.id,
          request.body?.model ?? options.config.geminiLiveModel,
        ),
      } satisfies VisitMutationResponse),
  );

  app.post<{ Params: { id: string }; Body: LiveTranscriptRequest }>(
    "/api/live/visits/:id/transcripts",
    async (request, reply) => {
      const { speaker, text } = request.body ?? {};
      if ((speaker !== "ai" && speaker !== "visitor") || typeof text !== "string") {
        return reply
          .status(400)
          .send({ error: "speaker and text are required", code: "INVALID_TRANSCRIPT" });
      }
      return reply.send({
        session: options.visitService.recordTranscript(request.params.id, speaker, text).session,
      } satisfies VisitMutationResponse);
    },
  );

  app.post<{ Params: { id: string }; Body: LiveOutcomeRequest }>(
    "/api/live/visits/:id/outcomes",
    async (request, reply) => {
      const proposal = request.body?.proposal;
      if (!proposal || typeof proposal !== "object") {
        return reply
          .status(400)
          .send({ error: "Outcome proposal is required", code: "INVALID_OUTCOME" });
      }
      const result = options.visitService.proposeOutcome(request.params.id, proposal);
      return reply.send({
        session: result.session,
        accepted: true,
        outcome: result.outcome,
        summary: result.summary,
        tool: LIVE_OUTCOME_TOOL,
      } satisfies LiveOutcomeResponse & { tool: string });
    },
  );

  app.post<{ Params: { id: string } }>("/api/live/visits/:id/interrupted", async (request, reply) =>
    reply.send({
      session: options.visitService.recordInterruption(request.params.id),
    } satisfies VisitMutationResponse),
  );

  app.post<{ Params: { id: string }; Body: LivePlaybackCompleteRequest }>(
    "/api/live/visits/:id/playback-complete",
    async (request, reply) => {
      const allowed: CompletionReason[] = [
        "conversation_complete",
        "visitor_ended",
        "inactivity",
        "timeout",
        "max_turns",
      ];
      const reason = request.body?.reason ?? "conversation_complete";
      if (!allowed.includes(reason))
        return reply
          .status(400)
          .send({ error: "Invalid completion reason", code: "INVALID_END_REASON" });
      return reply.send({
        session: options.visitService.completePlayback(
          request.params.id,
          reason,
          request.body?.responseId,
        ),
      } satisfies VisitMutationResponse);
    },
  );

  app.post<{ Params: { id: string }; Body: Partial<EndVisitRequest> }>(
    "/api/live/visits/:id/end",
    async (request, reply) => {
      const reason = request.body?.reason ?? "visitor_ended";
      if (reason !== "visitor_ended" && reason !== "inactivity")
        return reply.status(400).send({ error: "Invalid end reason", code: "INVALID_END_REASON" });
      return reply.send({
        session: options.visitService.endVisit(request.params.id, reason),
      } satisfies VisitMutationResponse);
    },
  );

  app.post<{ Params: { id: string }; Body: { reason?: string } }>(
    "/api/live/visits/:id/fail",
    async (request, reply) =>
      reply.send({
        session: options.visitService.failVisit(
          request.params.id,
          request.body?.reason ?? "Live API connection failed",
        ),
      } satisfies VisitMutationResponse),
  );

  app.get("/api/visits", async (_request, reply) =>
    reply.send({ visits: options.visitService.listVisits() } satisfies VisitListResponse),
  );
  app.get<{ Params: { id: string } }>("/api/visits/:id", async (request, reply) => {
    const session = options.visitService.getVisit(request.params.id);
    if (!session)
      return reply.status(404).send({ error: "Visit not found", code: "VISIT_NOT_FOUND" });
    return reply.send({
      session,
      events: options.visitService.listEvents(request.params.id),
    } satisfies VisitDetailResponse);
  });
  app.get("/api/resident/visits", async (_request, reply) =>
    reply.send({ visits: options.visitService.listResidentVisits() } satisfies VisitListResponse),
  );
  app.get<{ Params: { id: string } }>("/api/resident/visits/:id", async (request, reply) => {
    const session = options.visitService.getResidentVisit(request.params.id);
    if (!session)
      return reply
        .status(404)
        .send({ error: "Completed visit not found", code: "VISIT_NOT_FOUND" });
    return reply.send({
      session,
      events: options.visitService.listEvents(request.params.id),
    } satisfies VisitDetailResponse);
  });

  app.get("/api/resident/settings", async (_request, reply) =>
    reply.send({
      settings: options.visitService.getResidentSettings(),
    } satisfies ResidentSettingsResponse),
  );
  app.put("/api/resident/settings", async (request, reply) => {
    const body = request.body as UpdateResidentSettingsRequest | undefined;
    if (!body || !deliveryPolicies.includes(body.deliveryPolicy))
      return reply
        .status(400)
        .send({ error: "Unsupported delivery policy", code: "INVALID_DELIVERY_POLICY" });
    return reply.send({
      settings: options.visitService.updateResidentSettings(body.deliveryPolicy),
    } satisfies ResidentSettingsResponse);
  });
  app.get("/api/resident/profile", async (_request, reply) =>
    reply.send({
      profile: options.visitService.getResidentProfile(),
    } satisfies ResidentProfileResponse),
  );
  app.put("/api/resident/profile", async (request, reply) => {
    const profile = normalizeResidentProfile(
      request.body as UpdateResidentProfileRequest | undefined,
    );
    if (!profile)
      return reply
        .status(400)
        .send({ error: "Invalid resident profile", code: "INVALID_RESIDENT_PROFILE" });
    return reply.send({
      profile: options.visitService.updateResidentProfile(
        profile.householdName,
        profile.residentNames,
      ),
    } satisfies ResidentProfileResponse);
  });

  app.get<{ Querystring: { sessionId?: string } }>("/api/events", async (request, reply) => {
    writeEventStream(request, reply, (write) =>
      options.visitService.subscribe((event) => {
        if (!request.query.sessionId || event.sessionId === request.query.sessionId)
          write("visit", event);
      }),
    );
  });
  app.get("/api/resident/events", async (request, reply) => {
    writeEventStream(request, reply, (write) =>
      options.visitService.subscribe((event) => {
        if (event.type === "notification.requested") write("notification", event);
      }),
    );
  });

  app.get("/api/health", async (_request, reply) => {
    const services = {
      app: true,
      database: options.store.health(),
      geminiLiveConfigured: options.visitService.configured(),
    };
    return reply.send({
      status: services.database && services.geminiLiveConfigured ? "ok" : "degraded",
      services,
    } satisfies HealthResponse);
  });
  app.addHook("onClose", async () => {
    options.visitService.close();
    options.store.close();
  });
  return app;
};
