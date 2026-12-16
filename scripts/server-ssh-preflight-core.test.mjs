import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  buildSshArgs,
  classifySshFailure,
  evaluateServerProbe,
  parseProbeOutput,
} from "./server-ssh-preflight-core.mjs";

const execFileAsync = promisify(execFile);

describe("server SSH preflight", () => {
  it("builds a non-interactive strict SSH command", () => {
    expect(
      buildSshArgs({
        identity: "/tmp/id_ed25519",
        port: 2222,
        target: "vj@example.test",
      }),
    ).toEqual([
      "-o",
      "BatchMode=yes",
      "-o",
      "PasswordAuthentication=no",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ConnectTimeout=8",
      "-i",
      "/tmp/id_ed25519",
      "-o",
      "IdentitiesOnly=yes",
      "-p",
      "2222",
      "vj@example.test",
      "sh",
      "-s",
    ]);
  });

  it("accepts a complete supported server toolchain", () => {
    const probe = parseProbeOutput(`
vj_preflight_version=1
os=Linux
arch=aarch64
python_version=Python 3.12.8
node_version=v24.18.0
pnpm_version=10.20.1
ffmpeg=1
ffprobe=1
yt_dlp=1
service_manager=systemd
home_writable=1
disk_available_kb=20971520
`);

    expect(evaluateServerProbe(probe)).toMatchObject({ ok: true });
    expect(probe).toMatchObject({
      nodeVersion: "24.18.0",
      pythonVersion: "3.12.8",
      serviceManager: "systemd",
    });
  });

  it("reports every missing production prerequisite", () => {
    const result = evaluateServerProbe(
      parseProbeOutput(
        "vj_preflight_version=1\nos=Linux\npython_version=3.11.9",
      ),
    );

    expect(result.ok).toBe(false);
    expect(
      result.checks.filter((check) => !check.ok).map((check) => check.id),
    ).toEqual(
      expect.arrayContaining([
        "python",
        "node",
        "pnpm",
        "ffmpeg",
        "ffprobe",
        "yt-dlp",
        "service-manager",
        "home-writable",
        "disk-space",
      ]),
    );
  });

  it("classifies external SSH blockers without persisting raw output", () => {
    expect(classifySshFailure("Permission denied (publickey).")).toBe(
      "ssh-authentication-failed",
    );
    expect(classifySshFailure("Host key verification failed.")).toBe(
      "ssh-host-key-unverified",
    );
    expect(classifySshFailure("", true)).toBe("ssh-timeout");
  });

  it("runs the CLI probe to completion without leaving the SSH pipe open", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-ssh-preflight-"));
    const fakeSsh = path.join(root, "ssh");
    const reportPath = path.join(root, "report.json");

    try {
      await fs.writeFile(
        fakeSsh,
        `#!/bin/sh
cat >/dev/null
cat <<'EOF'
vj_preflight_version=1
os=Linux
arch=aarch64
python_version=Python 3.12.8
node_version=v24.18.0
pnpm_version=10.20.1
ffmpeg=1
ffprobe=1
yt_dlp=1
service_manager=systemd
home_writable=1
disk_available_kb=20971520
EOF
`,
        { mode: 0o700 },
      );

      const { stdout } = await execFileAsync(
        process.execPath,
        [
          path.resolve("scripts/server-ssh-preflight.mjs"),
          "--target",
          "vj@example.test",
          "--timeout-ms",
          "10000",
          "--report-json",
          reportPath,
        ],
        {
          env: { ...process.env, VJ_ENGINE_SSH_BIN: fakeSsh },
          timeout: 20_000,
        },
      );
      const stdoutReport = JSON.parse(stdout);
      const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
      const mode = (await fs.stat(reportPath)).mode & 0o777;

      expect(stdoutReport).toMatchObject({
        ok: true,
        target: "[ssh-target-redacted]",
      });
      expect(report).toMatchObject({
        ok: true,
        target: "[ssh-target-redacted]",
        transport: { blocker: null, exitCode: 0, timedOut: false },
      });
      expect(mode).toBe(0o600);
    } finally {
      await fs.rm(root, { force: true, recursive: true });
    }
  });
});
