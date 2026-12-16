import { loadEnvLocal } from "./env-local.mjs";
import { run } from "./run-command.mjs";

if (process.env.VJ_ENGINE_SKIP_ENV_LOCAL !== "1") {
  loadEnvLocal();
}

await run("bash", ["scripts/run-python.sh", ...process.argv.slice(2)], {
  env: { PYTHONPATH: "worker" },
});
