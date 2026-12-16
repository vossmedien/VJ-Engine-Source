import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function firstLanAddress(): string | null {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }

  return null;
}

export function buildRemoteUrl(
  host: string,
  port: number,
  token: string,
  clientBuildId: string,
): string {
  const url = new URL(`http://${host}:${port}/`);
  url.searchParams.set("token", token);

  if (clientBuildId) {
    url.searchParams.set("v", clientBuildId);
  }

  url.hash = "/remote";
  return url.toString();
}

export function resolveRemoteClientBuildId(staticRoot: string): string {
  const indexPath = path.join(staticRoot, "index.html");

  try {
    const html = fs.readFileSync(indexPath, "utf-8");
    const assetId = remoteClientBuildIdFromHtml(html);

    if (assetId) {
      return assetId;
    }

    const stat = fs.statSync(indexPath);
    return `mtime-${Math.round(stat.mtimeMs)}`;
  } catch {
    return "dev";
  }
}

export function remoteClientBuildIdFromHtml(html: string): string | null {
  const scriptMatch = html.match(
    /<script\b[^>]+src=["']\.?\/?assets\/([^"']+\.js)["']/,
  );

  if (scriptMatch?.[1]) {
    return scriptMatch[1];
  }

  const assetMatch = html.match(
    /<(?:script|link)\b[^>]+(?:src|href)=["']\.?\/?assets\/([^"']+)["']/,
  );
  return assetMatch?.[1] ?? null;
}
