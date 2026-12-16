const DEFAULT_TIMEOUT_MS = 15_000;

export function redactWebdriverMessage(value) {
  return String(value ?? "")
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "[device-id-redacted]",
    )
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{16}\b/gi, "[device-id-redacted]")
    .replace(/\/Users\/[^/\s]+/g, "[home]");
}

export async function createIphoneSafariSession(
  baseUrl,
  deviceName,
  options = {},
) {
  return await webdriverRequest(baseUrl, "/session", {
    body: {
      capabilities: {
        alwaysMatch: {
          browserName: "Safari",
          platformName: "iOS",
          "safari:deviceName": deviceName,
        },
      },
    },
    fetchImpl: options.fetchImpl,
    method: "POST",
    timeoutMs: options.timeoutMs,
  });
}

export async function deleteWebdriverSession(baseUrl, sessionId, options = {}) {
  return await webdriverRequest(baseUrl, `/session/${sessionId}`, {
    fetchImpl: options.fetchImpl,
    method: "DELETE",
    timeoutMs: options.timeoutMs,
  });
}

export async function navigateWebdriverSession(
  baseUrl,
  sessionId,
  url,
  options = {},
) {
  return await webdriverRequest(baseUrl, `/session/${sessionId}/url`, {
    body: { url },
    fetchImpl: options.fetchImpl,
    method: "POST",
    timeoutMs: options.timeoutMs,
  });
}

export async function webdriverScreenshot(baseUrl, sessionId, options = {}) {
  return await webdriverRequest(baseUrl, `/session/${sessionId}/screenshot`, {
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });
}

export async function setRemoteFileInput(
  baseUrl,
  sessionId,
  selector,
  file,
  options = {},
) {
  const response = await executeWebdriverScript(
    baseUrl,
    sessionId,
    `
      const [selector, name, type, base64] = arguments;
      const input = document.querySelector(selector);
      if (!(input instanceof HTMLInputElement) || input.type !== "file") {
        return { dispatched: false, reason: "file-input-not-found" };
      }
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      const uploadedFile = new File([bytes], name, { type });
      let files;
      if (typeof DataTransfer === "function") {
        const transfer = new DataTransfer();
        transfer.items.add(uploadedFile);
        files = transfer.files;
      } else {
        files = {
          0: uploadedFile,
          item: (index) => index === 0 ? uploadedFile : null,
          length: 1,
        };
      }
      Object.defineProperty(input, "files", {
        configurable: true,
        value: files,
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return { dispatched: true, sizeBytes: uploadedFile.size };
    `,
    [selector, file.name, file.mimeType, file.base64],
    options,
  );

  return response.value;
}

export async function remoteSurfaceSnapshot(baseUrl, sessionId, options = {}) {
  const response = await executeWebdriverScript(
    baseUrl,
    sessionId,
    `
      const clean = (value) => String(value || "").replace(/\\s+/g, " ").trim();
      const labels = (selector) => Array.from(document.querySelectorAll(selector))
        .map((element) => clean(element.querySelector("span")?.textContent || element.textContent))
        .filter(Boolean);
      const activeLabel = (selector) => {
        const element = document.querySelector(
          selector + '[aria-pressed="true"], ' +
          selector + '[aria-selected="true"]',
        );
        return clean(element?.querySelector("span")?.textContent || element?.textContent);
      };
      return {
        activeCreateTab: activeLabel(".remote-create-tab"),
        activeTopTab: activeLabel(".remote-tab"),
        buttonLabels: labels("button").slice(0, 100),
        createTabs: labels(".remote-create-tab"),
        hasAi: Boolean(document.querySelector(".remote-ai-card")),
        hasAiCancelAction: labels(".remote-ai-card button").includes("Abbrechen"),
        hasAutopilot: Boolean(document.querySelector(".remote-autopilot-summary")),
        hasAutopilotReferenceUpload: Boolean(document.querySelector(".remote-autopilot-theme-list input[type=file]")),
        hasLibrary: Boolean(document.querySelector(".remote-library-row")),
        hasLive: Boolean(document.querySelector(".remote-live-stack")),
        hasOperationsStatus: Boolean(document.querySelector(".remote-operations-card")),
        hasQueue: Boolean(document.querySelector(".remote-queue-mode")),
        hasReferenceUpload: Boolean(document.querySelector(".remote-ai-reference-images input[type=file]")),
        hasSystem: Boolean(document.querySelector(".remote-system-stack")),
        hasUpload: Boolean(document.querySelector(".remote-upload-card")),
        hasUploadInput: Boolean(document.querySelector(".remote-upload-card input[type=file]")),
        referenceImageCount: document.querySelectorAll(".remote-reference-strip button").length,
        selectedReferenceImageCount: document.querySelectorAll(".remote-reference-strip button.selected").length,
        title: document.title,
        topTabs: labels(".remote-tab"),
      };
    `,
    [],
    options,
  );

  return response.value;
}

export async function clickRemoteButton(
  baseUrl,
  sessionId,
  selector,
  label,
  options = {},
) {
  const response = await executeWebdriverScript(
    baseUrl,
    sessionId,
    `
      const [selector, expected] = arguments;
      const clean = (value) => String(value || "").replace(/\\s+/g, " ").trim();
      const matches = Array.from(document.querySelectorAll(selector)).filter((element) => {
        const visibleLabel = clean(element.querySelector("span")?.textContent || element.textContent);
        return visibleLabel === expected;
      });
      if (matches.length !== 1) {
        return { clicked: false, matchCount: matches.length };
      }
      matches[0].click();
      return { clicked: true, matchCount: 1 };
    `,
    [selector, label],
    options,
  );

  return response.value;
}

export async function waitForRemoteSurface(
  baseUrl,
  sessionId,
  predicate,
  options = {},
) {
  const timeoutMs = positiveNumber(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const pollMs = positiveNumber(options.pollMs, 250);
  const startedAt = Date.now();
  let snapshot = null;

  while (Date.now() - startedAt < timeoutMs) {
    snapshot = await remoteSurfaceSnapshot(baseUrl, sessionId, options);

    if (predicate(snapshot)) {
      return snapshot;
    }

    await delay(pollMs);
  }

  throw new Error(
    "physical iPhone remote surface did not reach expected state",
    {
      cause: snapshot,
    },
  );
}

export async function executeWebdriverScript(
  baseUrl,
  sessionId,
  script,
  args = [],
  options = {},
) {
  return await webdriverRequest(baseUrl, `/session/${sessionId}/execute/sync`, {
    body: { args, script },
    fetchImpl: options.fetchImpl,
    method: "POST",
    timeoutMs: options.timeoutMs,
  });
}

export async function webdriverRequest(baseUrl, pathname, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = positiveNumber(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const response = await fetchImpl(new URL(pathname, baseUrl), {
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers:
      options.body === undefined
        ? undefined
        : { "content-type": "application/json" },
    method: options.method ?? "GET",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const payload = await response.json().catch(() => ({
    value: {
      error: "invalid response",
      message: `WebDriver returned HTTP ${response.status} without JSON`,
    },
  }));

  return {
    httpStatus: response.status,
    ok: response.ok && !payload?.value?.error,
    value: actionableSessionError(payload?.value),
  };
}

function actionableSessionError(value) {
  const message = String(value?.message ?? "");

  if (
    value?.error !== "session not created" ||
    !/some devices were found, but could not be used/iu.test(message) ||
    /remote automation/iu.test(message)
  ) {
    return value;
  }

  return {
    ...value,
    message: `${message}\nSafari Remote Automation or device trust is unavailable.`,
  };
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
