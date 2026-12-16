#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveNativeCommand } from "./native-tool-command.mjs";

const require = createRequire(import.meta.url);
const args = parseArgs(process.argv.slice(2));
const controller = new AbortController();
let generatedPath = "";

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => controller.abort());
}

try {
  const request = await readRequest(args.requestJson);
  generatedPath = await renderVideo(args.dataDir, request, controller.signal);
  const ingest = await ingestVideo({
    dataDir: args.dataDir,
    filePath: generatedPath,
    pythonExecutable: args.pythonExecutable,
    request,
    signal: controller.signal,
  });
  const asset = ingest.find(
    (item) => item && ["ready", "duplicate"].includes(String(item.status)),
  );

  if (!asset?.asset_id) {
    throw new Error("AI video ingest did not produce a ready asset.");
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        status: "completed",
        assetId: asset.asset_id,
        deduped: Boolean(asset.deduped),
        mock: request.mock,
        providerId: "ai-google",
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.log(
    JSON.stringify(
      {
        ok: false,
        status: controller.signal.aborted ? "cancelled" : "error",
        error: safeError(error),
      },
      null,
      2,
    ),
  );
  process.exitCode = controller.signal.aborted ? 130 : 1;
} finally {
  if (generatedPath) {
    await fs.rm(generatedPath, { force: true }).catch(() => undefined);
  }
}

async function readRequest(requestPath) {
  const payload = JSON.parse(await fs.readFile(requestPath, "utf8"));

  if (
    !payload ||
    typeof payload !== "object" ||
    typeof payload.id !== "string" ||
    typeof payload.prompt !== "string" ||
    payload.confirmedCost !== true
  ) {
    throw new Error("Invalid server AI request.");
  }

  return payload;
}

async function renderVideo(dataDir, request, signal) {
  const outputDir = path.join(dataDir, "cache", "ai-video");
  const outputPath = path.join(outputDir, `${request.id}.mp4`);
  await fs.mkdir(outputDir, { recursive: true, mode: 0o700 });

  if (request.mock) {
    await generateMockVideo(outputPath, request.seconds, signal);
    return outputPath;
  }

  const modulePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../dist-electron/googleAiVideo.js",
  );
  const { renderGoogleVideo } = require(modulePath);
  const prompt = promptWithTrackContext(request.prompt, request.trackContext);
  return await renderGoogleVideo(
    dataDir,
    {
      id: request.id,
      providerId: "ai-google",
      status: "running",
      source: "manual",
      prompt,
      model: request.model,
      seconds: request.seconds,
      aspectRatio: request.aspectRatio,
      estimatedCostUsd: Number((request.seconds * 0.1).toFixed(2)),
      mock: false,
      playNext: false,
      title: request.title || "Server AI VJ Clip",
      trackContext: request.trackContext,
      createdAt: new Date().toISOString(),
    },
    signal,
  );
}

function promptWithTrackContext(prompt, context) {
  if (!context || typeof context !== "object") {
    return prompt;
  }
  const track = [context.title, context.artist].filter(Boolean).join(" by ");
  const details = [
    track ? `Track: ${track}.` : "",
    context.genre ? `Genre: ${context.genre}.` : "",
    context.bpm ? `Tempo: ${context.bpm} BPM.` : "",
    context.contextSummary ? `Context: ${context.contextSummary}` : "",
    context.lyricsSummary ? `Lyrics summary: ${context.lyricsSummary}` : "",
  ].filter(Boolean);
  return [prompt, ...details].join(" ");
}

async function generateMockVideo(outputPath, seconds, signal) {
  const ffmpeg = process.env.FFMPEG_PATH || resolveNativeCommand("ffmpeg");
  await runProcess(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=640x360:rate=30:duration=${seconds}`,
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-y",
      outputPath,
    ],
    { signal },
  );
  await fs.chmod(outputPath, 0o600);
}

async function ingestVideo(options) {
  const sourceMetadata = {
    aiRequestId: options.request.id,
    aspectRatio: options.request.aspectRatio,
    model: options.request.model,
    prompt: options.request.prompt,
    seconds: options.request.seconds,
    title: options.request.title || "Server AI VJ Clip",
    trackContext: options.request.trackContext,
  };
  const result = await runProcess(
    options.pythonExecutable,
    [
      "-m",
      "vj_engine",
      "ingest",
      options.filePath,
      "--data-dir",
      options.dataDir,
      "--provider",
      "ai-google",
      "--source-metadata-json",
      JSON.stringify(sourceMetadata),
      "--json",
    ],
    { signal: options.signal },
  );
  const payload = JSON.parse(result.stdout.trim());
  return Array.isArray(payload) ? payload : [];
}

function runProcess(command, commandArgs, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      env: process.env,
      signal: options.signal,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code, closeSignal) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(
        new Error(
          `${path.basename(command)} exited with ${code ?? closeSignal}: ` +
            (stderr.trim().split("\n").at(-1) || "no error output"),
        ),
      );
    });
  });
}

function parseArgs(argv) {
  const parsed = {
    requestJson: "",
    dataDir: "",
    pythonExecutable: "python3",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--request-json") {
      parsed.requestJson = path.resolve(argv[++index] || "");
    } else if (argument === "--data-dir") {
      parsed.dataDir = path.resolve(argv[++index] || "");
    } else if (argument === "--python-executable") {
      parsed.pythonExecutable = argv[++index] || parsed.pythonExecutable;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  if (!parsed.requestJson || !parsed.dataDir) {
    throw new Error("--request-json and --data-dir are required.");
  }
  return parsed;
}

function safeError(error) {
  let message = error instanceof Error ? error.message : String(error);
  const secret = process.env.GEMINI_API_KEY;
  if (secret) {
    message = message.replaceAll(secret, "[redacted]");
  }
  return message
    .replace(/([?&](?:key|token|api_key)=)[^&\s"']+/giu, "$1[redacted]")
    .slice(0, 1000);
}
