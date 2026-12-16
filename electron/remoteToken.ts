import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function readOrCreateRemoteToken(runtimeRoot: string): string {
  const configuredToken = process.env.VJ_ENGINE_REMOTE_TOKEN;

  if (configuredToken && configuredToken.length >= 12) {
    return configuredToken;
  }

  const tokenPath = path.join(runtimeRoot, "remote-token");

  try {
    const existingToken = fs.readFileSync(tokenPath, "utf-8").trim();

    if (existingToken.length >= 12) {
      return existingToken;
    }
  } catch {
    // Token file does not exist yet.
  }

  const token = crypto.randomBytes(18).toString("base64url");
  fs.writeFileSync(tokenPath, `${token}\n`, { mode: 0o600 });
  return token;
}
