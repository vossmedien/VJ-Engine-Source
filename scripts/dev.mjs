import { spawn } from "node:child_process";
import { run, root } from "./run-command.mjs";

await run("pnpm", ["build:runtime"]);

const child = spawn(
  "pnpm",
  [
    "exec",
    "concurrently",
    "-k",
    "-n",
    "VITE,ELECTRON",
    "vite --host 127.0.0.1",
    "wait-on tcp:5173 && VITE_DEV_SERVER_URL=http://127.0.0.1:5173 electron .",
  ],
  {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
