import WebSocket from "ws";

export function isOutputDebuggerTarget(target) {
  const title = String(target?.title ?? "");
  const url = String(target?.url ?? "");
  return title.includes("VJ Engine Output") || /#(?:\/|%2f)output/iu.test(url);
}

export function isControlDebuggerTarget(target) {
  const title = String(target?.title ?? "");
  const url = String(target?.url ?? "");
  const outputRoute = /#(?:\/|%2f)output/iu.test(url);
  const controlRoute = /#(?:\/|%2f)?$/iu.test(url);
  return !outputRoute && (title === "VJ Engine" || controlRoute);
}

export async function waitForDebuggerClient({
  port,
  predicate = () => true,
  timeoutMs,
}) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const remainingMs = Math.max(1, deadline - Date.now());
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(Math.min(2_000, remainingMs)),
      });
      const targets = await response.json();
      const page = Array.isArray(targets)
        ? targets.find(
            (target) =>
              target?.type === "page" &&
              target?.webSocketDebuggerUrl &&
              predicate(target),
          )
        : null;

      if (page) {
        return await createCdpClient(page.webSocketDebuggerUrl, {
          timeoutMs: Math.min(5_000, Math.max(1, deadline - Date.now())),
        });
      }
    } catch {
      // Chromium debugging endpoint is still starting.
    }

    await delay(150);
  }

  throw new Error("requested window debugger did not become ready");
}

function createCdpClient(url, { timeoutMs = 5_000 } = {}) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let nextId = 1;

  socket.on("message", (rawMessage) => {
    const message = JSON.parse(rawMessage.toString());
    const request = pending.get(message.id);

    if (!request) {
      return;
    }

    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) {
      request.reject(new Error(message.error.message));
    } else {
      request.resolve(message.result ?? {});
    }
  });
  socket.on("close", () => rejectPending("debugger socket closed"));
  socket.on("error", () => rejectPending("debugger socket failed"));

  const open = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error("debugger socket open timed out"));
    }, timeoutMs);
    socket.once("open", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  return open.then(() => ({
    close: () => {
      rejectPending("debugger client closed");
      socket.close();
    },
    send(method, params = {}, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`debugger request timed out: ${method}`));
        }, timeoutMs);
        pending.set(id, { reject, resolve, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  }));

  function rejectPending(message) {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(message));
    }
    pending.clear();
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
