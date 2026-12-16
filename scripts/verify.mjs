import { run } from "./run-command.mjs";

const steps = [
  "lint",
  "typecheck",
  "audit:quality",
  "test",
  "build",
  "smoke:playback-soak",
  "smoke:worker",
  "smoke:ingest",
  "smoke:curator",
  "smoke:event-set-e2e",
  "smoke:set-autopilot",
  "smoke:set-autopilot-runtime",
  "smoke:discovery-audit",
  "smoke:provider-readiness",
  "smoke:ai-budget",
  "smoke:ai-reference-provenance",
  "smoke:track-lyrics",
  "smoke:analysis",
  "smoke:headless",
  "smoke:backup",
  "smoke:server",
  "smoke:server-transport",
  "smoke:sqlite-runtime",
  "smoke:youtube",
  "smoke:app",
  "smoke:output",
  "smoke:output-memory",
  "smoke:remote",
  "smoke:library",
  "smoke:hardening",
  "smoke:release",
];

for (const step of steps) {
  await run("pnpm", [step]);
}
