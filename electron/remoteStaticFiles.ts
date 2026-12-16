import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export function contentType(filePath: string): string {
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  if (filePath.endsWith(".mp4")) return "video/mp4";
  if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
  return "text/html; charset=utf-8";
}

export function streamFile(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  filePath: string,
): void {
  const stat = fs.statSync(filePath);
  const rangeHeader = request.headers.range;
  const headers = {
    "content-type": contentType(filePath),
    "accept-ranges": "bytes",
    "cache-control": "no-store",
  };

  if (!rangeHeader) {
    response.writeHead(200, {
      ...headers,
      "content-length": stat.size,
    });
    fs.createReadStream(filePath).pipe(response);
    return;
  }

  const range = parseRange(rangeHeader, stat.size);

  if (!range) {
    response.writeHead(416, {
      ...headers,
      "content-range": `bytes */${stat.size}`,
    });
    response.end();
    return;
  }

  response.writeHead(206, {
    ...headers,
    "content-length": range.end - range.start + 1,
    "content-range": `bytes ${range.start}-${range.end}/${stat.size}`,
  });
  fs.createReadStream(filePath, range).pipe(response);
}

export function serveStaticFile(
  staticRoot: string,
  requestUrl: URL,
  response: http.ServerResponse,
): void {
  const requestedPath =
    requestUrl.pathname === "/" || requestUrl.pathname === "/remote"
      ? "index.html"
      : requestUrl.pathname.replace(/^\/+/, "");
  const resolvedPath = path.resolve(staticRoot, requestedPath);

  if (!isInside(staticRoot, resolvedPath) || !fs.existsSync(resolvedPath)) {
    writeText(response, 404, "not found", "text/plain; charset=utf-8");
    return;
  }

  const filePath = fs.statSync(resolvedPath).isDirectory()
    ? path.join(resolvedPath, "index.html")
    : resolvedPath;

  if (!fs.existsSync(filePath)) {
    writeText(response, 404, "not found", "text/plain; charset=utf-8");
    return;
  }

  response.writeHead(200, {
    "content-type": contentType(filePath),
    "cache-control": "no-store",
  });
  fs.createReadStream(filePath).pipe(response);
}

export function isInside(root: string, candidate: string): boolean {
  const relativePath = path.relative(path.resolve(root), candidate);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}

function parseRange(
  rangeHeader: string,
  fileSize: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);

  if (!match) {
    return null;
  }

  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : fileSize - 1;

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end >= fileSize
  ) {
    return null;
  }

  return { start, end };
}

function writeText(
  response: http.ServerResponse,
  status: number,
  payload: string,
  contentTypeHeader: string,
): void {
  response.writeHead(status, {
    "content-type": contentTypeHeader,
    "cache-control": "no-store",
  });
  response.end(payload);
}
