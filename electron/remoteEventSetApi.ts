import type http from "node:http";
import { z } from "zod";
import { safeReadJsonBody, writeJson } from "./remoteHttpUtils";
import type { RemoteServerOptions } from "./remoteServerTypes";
import { hasRemoteToken } from "./remoteTokenAuth";

const activateSchema = z
  .object({
    eventSetId: z.string().trim().min(1).max(96),
    versionId: z.string().trim().min(1).max(96),
    mode: z.enum(["manual", "spotify-live"]).default("manual"),
  })
  .strict();
const modeSchema = z
  .object({
    mode: z.enum(["manual", "spotify-live"]),
  })
  .strict();
const stepSchema = z
  .object({ delta: z.union([z.literal(-1), z.literal(1)]) })
  .strict();
const playbackSchema = z
  .object({
    action: z.enum(["start-set", "pause", "resume", "next", "previous"]),
  })
  .strict();
const prepareSchema = z
  .object({
    targetPerTrack: z.number().int().min(1).max(8).default(2),
    poolTarget: z.number().int().min(0).max(100).default(24),
    includeAi: z.boolean().default(false),
    aiBudgetUsd: z.number().min(0).max(1_000).default(0),
    aiCostConfirmed: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.includeAi &&
      (!value.aiCostConfirmed || value.aiBudgetUsd === 0)
    ) {
      context.addIssue({
        code: "custom",
        message: "ai_budget_confirmation_required",
      });
    }
    if (!value.includeAi && (value.aiCostConfirmed || value.aiBudgetUsd > 0)) {
      context.addIssue({ code: "custom", message: "ai_must_be_enabled" });
    }
  });

type Input = {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  requestUrl: URL;
  options: RemoteServerOptions;
  broadcast: () => void;
};

export async function handleRemoteEventSetApi(input: Input): Promise<void> {
  const { request, response, requestUrl, options, broadcast } = input;
  if (!hasRemoteToken(request, requestUrl, options.token)) {
    writeJson(response, 401, { ok: false, error: "unauthorized" });
    return;
  }
  try {
    const result = await dispatchRequest(request, requestUrl, options);
    writeJson(response, result.status, result.payload);
    if (request.method !== "GET" && result.status < 400) broadcast();
  } catch (error) {
    writeJson(response, 409, {
      ok: false,
      error:
        error instanceof Error
          ? error.message.slice(0, 160)
          : "event_set_request_failed",
    });
  }
}

async function dispatchRequest(
  request: http.IncomingMessage,
  requestUrl: URL,
  options: RemoteServerOptions,
): Promise<{ status: number; payload: unknown }> {
  const path = requestUrl.pathname;
  if (request.method === "GET") return dispatchGet(path, options);
  if (request.method === "POST") return dispatchPost(request, path, options);
  return notFound();
}

function dispatchGet(
  path: string,
  options: RemoteServerOptions,
): Promise<{ status: number; payload: unknown }> {
  return path === "/api/event-sets/status"
    ? result(options.getEventSetStatus, [])
    : Promise.resolve(notFound());
}

async function dispatchPost(
  request: http.IncomingMessage,
  path: string,
  options: RemoteServerOptions,
): Promise<{ status: number; payload: unknown }> {
  switch (path) {
    case "/api/event-sets/connect":
      return connectResult(request, options);
    case "/api/event-sets/sync":
      return result(options.syncEventSets, []);
    case "/api/event-sets/activate":
      return parseBody(request, options.activateEventSet, activateSchema);
    case "/api/event-sets/mode":
      return parseBody(request, options.setEventSetMode, modeSchema, "mode");
    case "/api/event-sets/step":
      return parseBody(request, options.stepEventSet, stepSchema, "delta");
    case "/api/event-sets/playback":
      return parseBody(
        request,
        options.controlEventSetPlayback,
        playbackSchema,
        "action",
      );
    case "/api/event-sets/prepare":
      return parseBody(request, options.prepareEventSet, prepareSchema);
    default:
      return preparationActionResult(path, options);
  }
}

async function connectResult(
  request: http.IncomingMessage,
  options: RemoteServerOptions,
) {
  const body = (await safeReadJsonBody(request)) as { locale?: unknown };
  return result(options.connectPlaylistCurator, [
    body.locale === "en" ? "en" : "de",
  ]);
}

async function parseBody<T extends Record<string, unknown>>(
  request: http.IncomingMessage,
  handler: ((value: T) => unknown) | undefined,
  schema: z.ZodType<T>,
): Promise<{ status: number; payload: unknown }>;
async function parseBody<T extends Record<string, unknown>, K extends keyof T>(
  request: http.IncomingMessage,
  handler: ((value: T[K]) => unknown) | undefined,
  schema: z.ZodType<T>,
  field: K,
): Promise<{ status: number; payload: unknown }>;
async function parseBody<T extends Record<string, unknown>, K extends keyof T>(
  request: http.IncomingMessage,
  handler: ((value: T | T[K]) => unknown) | undefined,
  schema: z.ZodType<T>,
  field?: K,
) {
  const parsed = schema.safeParse(await safeReadJsonBody(request));
  if (!parsed.success) return invalidPayload(parsed.error.issues[0]?.message);
  const value = field ? parsed.data[field] : parsed.data;
  return result(handler, [value]);
}

function preparationActionResult(path: string, options: RemoteServerOptions) {
  const match = path.match(
    /^\/api\/event-sets\/preparations\/([a-zA-Z0-9_-]{3,96})\/(cancel|resume)$/,
  );
  if (!match) return Promise.resolve(notFound());
  const handler =
    match[2] === "cancel"
      ? options.cancelEventSetPreparation
      : options.resumeEventSetPreparation;
  return result(handler, [match[1]]);
}

async function result<T extends unknown[]>(
  handler: ((...args: T) => unknown) | undefined,
  args: T,
): Promise<{ status: number; payload: unknown }> {
  if (!handler) {
    return {
      status: 503,
      payload: { ok: false, error: "event_sets_unavailable" },
    };
  }
  return { status: 200, payload: { ok: true, result: await handler(...args) } };
}

function invalidPayload(detail?: string): { status: number; payload: unknown } {
  return {
    status: 400,
    payload: { ok: false, error: "invalid_payload", detail },
  };
}

function notFound(): { status: number; payload: unknown } {
  return { status: 404, payload: { ok: false, error: "not_found" } };
}
