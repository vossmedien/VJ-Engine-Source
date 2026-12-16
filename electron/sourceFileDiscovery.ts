import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function newestExistingPath(candidates: string[]): string | undefined {
  return candidates
    .filter(fs.existsSync)
    .map((candidate) => ({
      candidate,
      modifiedAt: safeMtime(candidate)?.getTime() ?? 0,
    }))
    .sort((left, right) => right.modifiedAt - left.modifiedAt)[0]?.candidate;
}

export function expandGlob(candidate: string): string[] {
  if (!candidate.includes("*")) return [candidate];
  try {
    return fs.globSync(candidate).slice(0, 1_000);
  } catch {
    return [];
  }
}

export function expandHome(value: string): string {
  return value.startsWith("~/")
    ? path.join(os.homedir(), value.slice(2))
    : value;
}

export function safeStat(value: string | undefined): fs.Stats | null {
  if (!value) return null;
  try {
    return fs.statSync(value);
  } catch {
    return null;
  }
}

export function safeMtime(value: string | undefined): Date | null {
  return safeStat(value)?.mtime ?? null;
}
