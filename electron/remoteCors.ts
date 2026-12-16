import http from "node:http";

const CORS_ALLOWED_METHODS = "DELETE, GET, OPTIONS, POST";
const CORS_ALLOWED_HEADERS = "authorization, content-type";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export function handleLocalCorsRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
): boolean {
  const origin = firstHeaderValue(request.headers.origin);

  if (!origin || !isLoopbackHttpOrigin(origin)) {
    return false;
  }

  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Methods", CORS_ALLOWED_METHODS);
  response.setHeader("Access-Control-Allow-Headers", CORS_ALLOWED_HEADERS);
  response.setHeader("Access-Control-Max-Age", "600");
  response.setHeader("Vary", "Origin");

  if (request.method !== "OPTIONS") {
    return false;
  }

  response.writeHead(204);
  response.end();
  return true;
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

function isLoopbackHttpOrigin(value: string): boolean {
  try {
    const origin = new URL(value);
    return origin.protocol === "http:" && LOOPBACK_HOSTS.has(origin.hostname);
  } catch {
    return false;
  }
}
