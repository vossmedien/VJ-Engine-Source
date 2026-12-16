import http from "node:http";
import { type RawData } from "ws";

export function parseRequestUrl(request: http.IncomingMessage): URL {
  return new URL(
    request.url ?? "/",
    `http://${request.headers.host ?? "localhost"}`,
  );
}

export function writeJson(
  response: http.ServerResponse,
  status: number,
  payload: unknown,
): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

export function writeHtml(
  response: http.ServerResponse,
  status: number,
  html: string,
): void {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "text/html; charset=utf-8",
  });
  response.end(html);
}

export async function readJsonBody(
  request: http.IncomingMessage,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;

    if (size > 64 * 1024) {
      throw new Error("remote payload too large");
    }

    chunks.push(buffer);
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf-8")) as unknown;
}

export async function safeReadJsonBody(
  request: http.IncomingMessage,
): Promise<unknown> {
  try {
    return await readJsonBody(request);
  } catch {
    return {};
  }
}

export function parseSocketPayload(message: RawData): unknown {
  const raw = Array.isArray(message)
    ? Buffer.concat(message).toString("utf-8")
    : Buffer.from(message as Buffer).toString("utf-8");

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return {};
  }
}
