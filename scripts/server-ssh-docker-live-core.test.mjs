import { describe, expect, it } from "vitest";
import {
  buildRemoteSshArgs,
  evaluateContainerInspection,
  parseKeyValueOutput,
  parseRemoteSmokeOutput,
  REMOTE_REPORT_END,
  REMOTE_REPORT_START,
  REMOTE_TOOLCHAIN_END,
  REMOTE_TOOLCHAIN_START,
  safeRemoteBlocker,
  safeRemoteDiagnostic,
  validateRemoteTarget,
} from "./server-ssh-docker-live-core.mjs";

describe("server SSH Docker live smoke", () => {
  it("builds strict passwordless SSH arguments", () => {
    expect(
      buildRemoteSshArgs({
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

  it("rejects targets that could add SSH arguments", () => {
    expect(() => validateRemoteTarget("-oProxyCommand=bad")).toThrow(
      "invalid_ssh_target",
    );
    expect(() => validateRemoteTarget("vj@example.test extra")).toThrow(
      "invalid_ssh_target",
    );
  });

  it("parses only marked report and toolchain output", () => {
    const output = `ignored setup line
${REMOTE_TOOLCHAIN_START}
python_version=3.12.3
node_version=24.18.0
${REMOTE_TOOLCHAIN_END}
${REMOTE_REPORT_START}
{"ok":true,"security":{"tokenLeaked":false}}
${REMOTE_REPORT_END}
ignored trailer`;

    expect(parseRemoteSmokeOutput(output)).toEqual({
      report: { ok: true, security: { tokenLeaked: false } },
      toolchain: { node_version: "24.18.0", python_version: "3.12.3" },
    });
    expect(parseKeyValueOutput("unsafe key=value\nok=1")).toEqual({ ok: "1" });
  });

  it("requires explicit report markers", () => {
    expect(() => parseRemoteSmokeOutput('{"ok":true}')).toThrow(
      "remote report marker missing",
    );
  });

  it("evaluates enforced limits and secret-safe blockers", () => {
    expect(
      evaluateContainerInspection({
        State: { ExitCode: 0, OOMKilled: false, Running: false },
        HostConfig: {
          Memory: 4_294_967_296,
          NanoCpus: 2_000_000_000,
          PidsLimit: 512,
        },
      }),
    ).toEqual({
      exitCode: 0,
      memoryLimitBytes: 4_294_967_296,
      nanoCpus: 2_000_000_000,
      oomKilled: false,
      pidsLimit: 512,
      running: false,
    });
    expect(safeRemoteBlocker("container", new Error("private failure"))).toBe(
      "container-failed",
    );
    expect(
      safeRemoteDiagnostic(
        "fetch https://packages.example.test/file\nfailed /private/root/token.txt\ntoken=private-value",
      ),
    ).toBe("fetch [url-redacted] | failed [path-redacted] | token=[redacted]");
  });
});
