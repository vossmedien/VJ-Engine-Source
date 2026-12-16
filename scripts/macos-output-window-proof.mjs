import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveNativeCommand } from "./native-tool-command.mjs";

const ffmpegCommand = resolveNativeCommand("ffmpeg");
const maximumMovingFrameSimilarity = 0.995;

const windowListScript = `
import CoreGraphics
import Foundation

let source = CGWindowListCopyWindowInfo(
  [.optionOnScreenOnly, .excludeDesktopElements],
  kCGNullWindowID
) as? [[String: Any]] ?? []
let windows: [[String: Any]] = source.compactMap { item in
  let name = item[kCGWindowName as String] as? String ?? ""
  let number = (item[kCGWindowNumber as String] as? NSNumber)?.uint32Value ?? 0
  let ownerPid = (item[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? 0
  let onscreen = (item[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue ?? false
  guard number > 0 else { return nil }
  return [
    "alpha": (item[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1,
    "bounds": item[kCGWindowBounds as String] ?? [:],
    "layer": (item[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0,
    "name": name,
    "number": number,
    "onscreen": onscreen,
    "owner": item[kCGWindowOwnerName as String] ?? "",
    "ownerPid": ownerPid,
  ]
}
let data = try! JSONSerialization.data(withJSONObject: windows)
print(String(data: data, encoding: .utf8)!)
`;

export async function captureMacOutputPlayback({
  root,
  screenshotPath,
  timeoutMs,
  windowName = "VJ Engine Output",
  windowNumber = null,
  ownerPid = null,
}) {
  const deadline = Date.now() + timeoutMs;
  const absolutePath = path.resolve(root, screenshotPath);
  const initialPath = `${absolutePath}.initial.png`;
  let lastError = null;

  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.rm(absolutePath, { force: true });

  try {
    while (Date.now() < deadline) {
      try {
        const initialCapture = await captureVisibleFrame({
          outputPath: initialPath,
          ownerPid,
          windowName,
          windowNumber,
        });
        await delay(500);
        const currentCapture = await captureVisibleFrame({
          expectedBounds: initialCapture.bounds,
          outputPath: absolutePath,
          ownerPid,
          windowName,
          windowNumber: initialCapture.windowNumber,
        });
        const [initial, current] = await Promise.all([
          inspectCapture(initialPath),
          inspectCapture(absolutePath),
        ]);
        const motion = await inspectMotion(initialPath, absolutePath);

        if (
          initial.bytes > 10_000 &&
          current.bytes > 10_000 &&
          initial.sha256 !== current.sha256 &&
          motion.changed
        ) {
          await fs.chmod(absolutePath, 0o600);
          return {
            bounds: currentCapture.bounds,
            captureMode: "screen-region",
            changed: true,
            currentBytes: current.bytes,
            currentSha256: current.sha256.slice(0, 16),
            initialBytes: initial.bytes,
            initialSha256: initial.sha256.slice(0, 16),
            motion,
            owner: currentCapture.owner,
            ownerPid: currentCapture.ownerPid,
            screenshotPath: path.relative(root, absolutePath),
            windowName: currentCapture.windowName,
            windowNumber: currentCapture.windowNumber,
            zOrderSnapshots: [
              ...initialCapture.zOrderSnapshots,
              ...currentCapture.zOrderSnapshots,
            ],
          };
        }
      } catch (error) {
        lastError = error;
      }

      await delay(200);
    }
  } finally {
    await fs.rm(initialPath, { force: true });
  }

  await fs.rm(absolutePath, { force: true });
  const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
  throw new Error(`macOS output window did not show moving video${detail}`);
}

async function listOutputWindows() {
  const output = await captureCommand("/usr/bin/swift", [
    "-e",
    windowListScript,
  ]);
  const parsed = JSON.parse(output.trim() || "[]");
  return Array.isArray(parsed)
    ? parsed.map((window, zIndex) => ({ ...window, zIndex }))
    : [];
}

async function captureVisibleFrame({
  expectedBounds = null,
  outputPath,
  ownerPid,
  windowName,
  windowNumber,
}) {
  const before = await resolveVisibleTarget({
    expectedBounds,
    ownerPid,
    windowName,
    windowNumber,
  });
  await captureCommand("/usr/sbin/screencapture", [
    "-x",
    "-R",
    before.region,
    outputPath,
  ]);
  const after = await resolveVisibleTarget({
    expectedBounds: before.bounds,
    ownerPid,
    windowName,
    windowNumber: before.window.number,
  });
  if (before.region !== after.region) {
    throw new Error(
      "output window bounds changed while capturing visible proof",
    );
  }
  return {
    bounds: after.bounds,
    owner: after.window.owner,
    ownerPid: after.window.ownerPid,
    windowName: after.window.name,
    windowNumber: after.window.number,
    zOrderSnapshots: [before.snapshot, after.snapshot],
  };
}

async function resolveVisibleTarget({
  expectedBounds,
  ownerPid,
  windowName,
  windowNumber,
}) {
  const windows = await listOutputWindows();
  const matches = windows.filter(
    (window) =>
      window.name === windowName &&
      (windowNumber === null || windowNumber === undefined
        ? true
        : Number(window.number) === Number(windowNumber)) &&
      (ownerPid === null || ownerPid === undefined
        ? true
        : Number(window.ownerPid) === Number(ownerPid)),
  );
  if (matches.length !== 1) {
    throw new Error(
      `expected exactly one output window, found ${matches.length}`,
    );
  }

  const window = matches[0];
  const bounds = normalizedBounds(window.bounds);
  const region = captureRegion(bounds);
  if (
    !window.onscreen ||
    Number(window.alpha ?? 1) <= 0.01 ||
    Number(window.layer) !== 0 ||
    !region
  ) {
    throw new Error("output window is not visibly capturable at layer 0");
  }
  if (expectedBounds && !sameBounds(bounds, expectedBounds)) {
    throw new Error("output window bounds changed between visible captures");
  }

  const proofRegion = centerRegion(bounds, 0.6);
  const windowsAbove = windows.slice(0, window.zIndex);
  const blockers = windowsAbove.filter(
    (candidate) =>
      candidate.onscreen === true &&
      Number(candidate.alpha ?? 1) > 0.01 &&
      overlaps(normalizedBounds(candidate.bounds), proofRegion),
  );
  if (blockers.length > 0) {
    throw new Error(
      `output window is occluded in the proof region by ${blockers
        .map(describeWindow)
        .join(", ")}`,
    );
  }

  return {
    bounds,
    region,
    snapshot: {
      blockers: [],
      proofRegion,
      target: summarizeWindow(window),
      windowsAbove: windowsAbove.map(summarizeWindow),
    },
    window,
  };
}

function captureRegion(bounds) {
  if (!bounds) return null;
  const x = Number(bounds.X);
  const y = Number(bounds.Y);
  const width = Number(bounds.Width);
  const height = Number(bounds.Height);
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return [x, y, width, height].map((value) => Math.round(value)).join(",");
}

function normalizedBounds(value) {
  const bounds = value ?? {};
  const normalized = {
    Height: Math.round(Number(bounds.Height)),
    Width: Math.round(Number(bounds.Width)),
    X: Math.round(Number(bounds.X)),
    Y: Math.round(Number(bounds.Y)),
  };
  return Object.values(normalized).every(Number.isFinite) ? normalized : null;
}

function sameBounds(left, right) {
  const normalizedRight = normalizedBounds(right);
  return (
    Boolean(left) &&
    Boolean(normalizedRight) &&
    left.X === normalizedRight.X &&
    left.Y === normalizedRight.Y &&
    left.Width === normalizedRight.Width &&
    left.Height === normalizedRight.Height
  );
}

function centerRegion(bounds, fraction) {
  if (!bounds) return null;
  const insetX = (bounds.Width * (1 - fraction)) / 2;
  const insetY = (bounds.Height * (1 - fraction)) / 2;
  return {
    Height: bounds.Height * fraction,
    Width: bounds.Width * fraction,
    X: bounds.X + insetX,
    Y: bounds.Y + insetY,
  };
}

function overlaps(left, right) {
  if (!left || !right || left.Width <= 0 || left.Height <= 0) return false;
  return (
    left.X < right.X + right.Width &&
    left.X + left.Width > right.X &&
    left.Y < right.Y + right.Height &&
    left.Y + left.Height > right.Y
  );
}

function summarizeWindow(window) {
  return {
    alpha: Number(window.alpha ?? 1),
    bounds: normalizedBounds(window.bounds),
    layer: Number(window.layer),
    name: String(window.name ?? ""),
    number: Number(window.number),
    onscreen: window.onscreen === true,
    owner: String(window.owner ?? ""),
    ownerPid: Number(window.ownerPid),
    zIndex: Number(window.zIndex),
  };
}

function describeWindow(window) {
  const owner = String(window.owner || "unknown-owner");
  const name = String(window.name || "untitled");
  return `${owner}/${name}#${Number(window.number)}`;
}

async function inspectCapture(filePath) {
  const data = await fs.readFile(filePath);
  return {
    bytes: data.byteLength,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}

async function inspectMotion(initialPath, currentPath) {
  const roi = "crop=iw*0.6:ih*0.6:iw*0.2:ih*0.2,scale=320:200:flags=bilinear";
  const filter = `[0:v]${roi}[initial];[1:v]${roi}[current];[initial][current]ssim`;
  const result = await captureCommandOutput(ffmpegCommand, [
    "-hide_banner",
    "-nostdin",
    "-i",
    initialPath,
    "-i",
    currentPath,
    "-lavfi",
    filter,
    "-f",
    "null",
    "-",
  ]);
  const match = /\bAll:([0-9.]+)/u.exec(result.stderr);
  const similarity = Number(match?.[1]);
  if (!Number.isFinite(similarity)) {
    throw new Error("could not measure output-window frame similarity");
  }
  return {
    changed: similarity < maximumMovingFrameSimilarity,
    maximumSimilarity: maximumMovingFrameSimilarity,
    roi: "center-60-percent",
    similarity,
  };
}

async function captureCommand(command, args) {
  return (await captureCommandOutput(command, args)).stdout;
}

function captureCommandOutput(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) {
        resolve({ stderr, stdout });
      } else {
        reject(
          new Error(
            `${path.basename(command)} failed (${code ?? signal}): ${stderr.trim()}`,
          ),
        );
      }
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
