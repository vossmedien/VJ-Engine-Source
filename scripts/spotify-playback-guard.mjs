import { spawn } from "node:child_process";

export async function isolateSpotifyPlayback() {
  if (!(await processNamedRunning("Spotify"))) {
    return {
      pausedForTest: false,
      positionSeconds: 0,
      volume: 0,
      wasPlaying: false,
      wasRunning: false,
    };
  }

  const output = await runAppleScript(`
    tell application "Spotify"
      set previousState to player state as text
      set previousVolume to sound volume
      set previousPosition to player position
      if player state is playing then pause
      return previousState & "|" & previousVolume & "|" & previousPosition
    end tell
  `);
  const [state = "", volume = "0", position = "0"] = output.split("|");

  return {
    pausedForTest: state === "playing",
    positionSeconds: localeNumber(position),
    volume: localeNumber(volume),
    wasPlaying: state === "playing",
    wasRunning: true,
  };
}

export async function restoreSpotifyPlayback(snapshot) {
  if (!snapshot.wasRunning) {
    return { reason: "not-running-before-test", restored: true };
  }

  if (!(await processNamedRunning("Spotify"))) {
    return { reason: "spotify-closed-during-test", restored: false };
  }

  try {
    await runAppleScript(`
      tell application "Spotify"
        set sound volume to ${boundedNumber(snapshot.volume, 0, 100)}
        set player position to ${boundedNumber(
          snapshot.positionSeconds,
          0,
          86400,
        )}
        if ${snapshot.wasPlaying ? "true" : "false"} then
          play
        else
          pause
        end if
      end tell
    `);
    return { reason: "restored", restored: true };
  } catch (error) {
    return {
      reason: error instanceof Error ? error.message : String(error),
      restored: false,
    };
  }
}

function processNamedRunning(name) {
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/pgrep", ["-x", name], {
      stdio: "ignore",
    });
    child.on("error", reject);
    child.on("close", (code) => resolve(code === 0));
  });
}

function runAppleScript(source, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/osascript", ["-e", source], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stdout = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(
          new Error(
            `Spotify AppleScript failed (${code ?? signal ?? "unknown"}): ${stderr.trim()}`,
          ),
        );
      }
    });
  });
}

function localeNumber(value) {
  const number = Number(String(value).trim().replace(",", "."));
  return Number.isFinite(number) ? number : 0;
}

function boundedNumber(value, min, max) {
  const number = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(number) ? number : min));
}
