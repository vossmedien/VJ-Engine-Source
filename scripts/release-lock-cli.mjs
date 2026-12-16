import path from "node:path";
import { assertOwnedReleaseLock, withReleaseLock } from "./release-lock.mjs";
import { releaseNodeInvocation, root, run } from "./run-command.mjs";

const [, , command, ...args] = process.argv;

if (!command) {
  throw new Error("Release lock command is required.");
}

const lockPath = path.join(root, "outputs", ".release-lock");
const inheritedToken = process.env.VJ_ENGINE_RELEASE_LOCK_TOKEN?.trim();
releaseNodeInvocation([]);
const invocation =
  command === "node" ? releaseNodeInvocation(args) : { args, command };

if (inheritedToken) {
  await assertOwnedReleaseLock(lockPath, inheritedToken);
  await run(invocation.command, invocation.args);
} else {
  await withReleaseLock({
    lockPath,
    task: (token) =>
      run(invocation.command, invocation.args, {
        env: { VJ_ENGINE_RELEASE_LOCK_TOKEN: token },
      }),
  });
}
