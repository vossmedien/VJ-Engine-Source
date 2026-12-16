import http from "node:http";
import { Readable, Writable } from "node:stream";
import type { RemoteServer } from "./remoteServer";

const inProcessRemotes = new Map<string, RemoteServer>();
let remoteHostIndex = 0;

export function registerInProcessRemote(remote: RemoteServer): string {
  const host = `remote-${++remoteHostIndex}.test`;
  inProcessRemotes.set(host, remote);
  return `http://${host}`;
}

export function unregisterInProcessRemote(remote: RemoteServer | null): void {
  for (const [host, testRemote] of inProcessRemotes) {
    if (testRemote === remote) {
      inProcessRemotes.delete(host);
    }
  }
}

export async function requestJson(
  url: string,
  method: "DELETE" | "GET" | "OPTIONS" | "POST" | "PUT",
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown>;
  status: number;
}> {
  const parsedUrl = new URL(url);
  const inProcessRemote = inProcessRemotes.get(parsedUrl.hostname);

  if (inProcessRemote) {
    return requestInProcessJson(
      inProcessRemote,
      parsedUrl,
      method,
      body,
      headers,
    );
  }

  return new Promise((resolve, reject) => {
    const request = http.request(url, { headers, method }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({
          headers: response.headers,
          json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
          status: response.statusCode ?? 0,
        });
      });
    });

    request.on("error", reject);

    if (body) {
      request.setHeader("content-type", "application/json");
      request.write(JSON.stringify(body));
    }

    request.end();
  });
}

async function requestInProcessJson(
  remote: RemoteServer,
  requestUrl: URL,
  method: "DELETE" | "GET" | "OPTIONS" | "POST" | "PUT",
  body: unknown,
  headers: Record<string, string>,
): Promise<{
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown>;
  status: number;
}> {
  const requestHeaders = normalizeTestHeaders({
    host: requestUrl.host,
    ...headers,
  });

  if (body !== undefined) {
    requestHeaders["content-type"] = "application/json";
  }

  const request = new TestIncomingMessage(
    method,
    `${requestUrl.pathname}${requestUrl.search}`,
    requestHeaders,
    body !== undefined ? JSON.stringify(body) : "",
  );
  const response = new TestServerResponse();

  await (
    remote as unknown as {
      handleHttpRequest: (
        request: http.IncomingMessage,
        response: http.ServerResponse,
      ) => Promise<void>;
    }
  ).handleHttpRequest(
    request as unknown as http.IncomingMessage,
    response as unknown as http.ServerResponse,
  );

  if (!response.writableEnded) {
    response.end();
  }

  await response.finished;

  const raw = Buffer.concat(response.chunks).toString("utf8");
  return {
    headers: response.headers,
    json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
    status: response.statusCode,
  };
}

function normalizeTestHeaders(
  headers: Record<string, string>,
): http.IncomingHttpHeaders {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
}

class TestIncomingMessage extends Readable {
  readonly headers: http.IncomingHttpHeaders;
  readonly method: string;
  readonly url: string;
  private sent = false;
  private readonly body: string;

  constructor(
    method: string,
    url: string,
    headers: http.IncomingHttpHeaders,
    body: string,
  ) {
    super();
    this.headers = headers;
    this.method = method;
    this.url = url;
    this.body = body;
  }

  override _read(): void {
    if (this.sent) {
      this.push(null);
      return;
    }

    this.sent = true;
    if (this.body) {
      this.push(Buffer.from(this.body, "utf8"));
    }
    this.push(null);
  }
}

class TestServerResponse extends Writable {
  readonly chunks: Buffer[] = [];
  readonly headers: http.IncomingHttpHeaders = {};
  readonly finished = new Promise<void>((resolve) => {
    this.once("finish", resolve);
  });
  statusCode = 200;

  setHeader(name: string, value: number | string | readonly string[]): this {
    this.headers[name.toLowerCase()] = value as string | string[];
    return this;
  }

  getHeader(name: string): number | string | string[] | undefined {
    return this.headers[name.toLowerCase()];
  }

  writeHead(
    statusCode: number,
    statusMessageOrHeaders?: http.OutgoingHttpHeaders | string,
    maybeHeaders?: http.OutgoingHttpHeaders,
  ): this {
    this.statusCode = statusCode;
    const headers =
      typeof statusMessageOrHeaders === "string"
        ? maybeHeaders
        : statusMessageOrHeaders;

    if (headers) {
      for (const [name, value] of Object.entries(headers)) {
        if (value !== undefined) {
          this.setHeader(name, value);
        }
      }
    }

    return this;
  }

  override _write(
    chunk: Buffer | string,
    encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(
      Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding),
    );
    callback();
  }
}
