import { spawn } from "node:child_process";

export function envPositiveInt(name, fallback) {
  const value = Number(process.env[name]);

  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function killProcessTree(pid, signal = "SIGTERM") {
  if (!Number.isFinite(pid) || pid <= 0) {
    return;
  }

  try {
    process.kill(-pid, signal);
    return;
  } catch {
    // Fall back to killing the root process when no process group exists.
  }

  try {
    process.kill(pid, signal);
  } catch {
    // The process may have already exited.
  }
}

export async function processTreeRssKb(rootPid) {
  const snapshot = await processTreeSnapshot(rootPid);

  return snapshot?.rssKb ?? null;
}

export async function processTreeSnapshot(rootPid) {
  if (!Number.isFinite(rootPid) || rootPid <= 0) {
    return null;
  }

  const output = await readProcessTable();
  return processTreeSnapshotFromTable(rootPid, output);
}

export function processTreeSnapshotFromTable(rootPid, output) {
  if (!Number.isFinite(rootPid) || rootPid <= 0) {
    return null;
  }

  const rows = String(output)
    .trim()
    .split(/\n+/)
    .map((line) => {
      const match = line.match(
        /^\s*(\d+)\s+(\d+)\s+(\d+)(?:\s+(\d+(?:\.\d+)?))?\s*(.*)$/,
      );

      if (!match) {
        return null;
      }

      return {
        command: match[5],
        cpuPercent: match[4] === undefined ? 0 : Number(match[4]),
        pid: Number(match[1]),
        ppid: Number(match[2]),
        rssKb: Number(match[3]),
      };
    })
    .filter(
      (row) =>
        row &&
        Number.isFinite(row.pid) &&
        Number.isFinite(row.ppid) &&
        Number.isFinite(row.rssKb) &&
        Number.isFinite(row.cpuPercent),
    );
  const byParent = new Map();
  const byPid = new Map();

  for (const row of rows) {
    byPid.set(row.pid, row);
    const children = byParent.get(row.ppid) ?? [];
    children.push(row.pid);
    byParent.set(row.ppid, children);
  }

  if (!byPid.has(rootPid)) {
    return null;
  }

  const processes = [];
  const stack = [rootPid];
  const seen = new Set();

  while (stack.length) {
    const pid = stack.pop();

    if (seen.has(pid)) {
      continue;
    }

    seen.add(pid);
    const row = byPid.get(pid);
    if (row) {
      processes.push({
        kind: classifyProcessKind(row.command),
        cpuPercent: row.cpuPercent,
        pid: row.pid,
        ppid: row.ppid,
        rssKb: row.rssKb,
      });
    }

    for (const child of byParent.get(pid) ?? []) {
      stack.push(child);
    }
  }

  processes.sort(
    (left, right) => right.rssKb - left.rssKb || left.pid - right.pid,
  );

  return {
    cpuPercent: processes.reduce(
      (total, process) => total + process.cpuPercent,
      0,
    ),
    processes,
    rssKb: processes.reduce((total, process) => total + process.rssKb, 0),
  };
}

export function classifyProcessKind(command) {
  const value = String(command ?? "");
  const lower = value.toLowerCase();

  if (
    lower.includes("--type=renderer") ||
    lower.includes("helper (renderer)")
  ) {
    return "electron-renderer";
  }

  if (lower.includes("--type=gpu-process") || lower.includes("helper (gpu)")) {
    return "electron-gpu";
  }

  if (lower.includes("--type=utility") || lower.includes("helper (plugin)")) {
    return "electron-utility";
  }

  if (/(^|[\s/])ffprobe(?:\s|$)/i.test(value)) {
    return "ffprobe";
  }

  if (/(^|[\s/])ffmpeg(?:\s|$)/i.test(value)) {
    return "ffmpeg";
  }

  if (/\bvj_engine\s+curator\b/i.test(value)) {
    return "curator";
  }

  if (lower.includes("crashpad_handler")) {
    return "electron-crashpad";
  }

  if (
    lower.includes("electron.app/contents/macos/electron") ||
    (lower.includes(".app/contents/macos/") && !lower.includes(" helper"))
  ) {
    return "electron-main";
  }

  if (/(^|[\s/])node(?:\s|$)/i.test(value) || lower.includes("/pnpm")) {
    return "node";
  }

  if (/(^|[\s/])python(?:\d+(?:\.\d+)*)?(?:\s|$)/i.test(value)) {
    return "python";
  }

  return "other";
}

function readProcessTable() {
  return new Promise((resolve, reject) => {
    const child = spawn("ps", ["-axo", "pid=,ppid=,rss=,%cpu=,command="], {
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }

      reject(new Error(`ps failed with code ${code}: ${stderr}`));
    });
  });
}
