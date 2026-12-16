#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AiVideoJobs } from "../dist-electron/aiVideoJobs.js";
import { aiVideoJobStorePath } from "../dist-electron/aiVideoJobStore.js";
import { autopilotAiRefillRequest } from "../dist-electron/autopilotAiRefill.js";
import { annotateAutopilotAiFallback } from "../dist-electron/autopilotContinuationBlock.js";
import { createInitialPlayerState } from "../dist-electron/playerState.js";

const runtimeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vj-ai-budget-"));
const originalGeminiKey = process.env.GEMINI_API_KEY;
const originalFetch = globalThis.fetch;
const smokeGeminiKey = "SMOKE_GEMINI_KEY_SHOULD_NOT_PERSIST";

class FailIfCalledWorker {
  runCancellable() {
    throw new Error("Worker must not run during AI budget smoke");
  }
}

try {
  process.env.GEMINI_API_KEY = smokeGeminiKey;
  const manager = new AiVideoJobs({
    runtimeRoot,
    worker: new FailIfCalledWorker(),
    onAssetReady: () => {
      throw new Error("AI budget smoke must not ingest assets");
    },
  });

  globalThis.fetch = abortableNeverFetch;
  const reservedJob = manager.start({
    confirmedCost: true,
    mock: false,
    prompt: "budget smoke running reservation",
    seconds: 8,
  });
  await waitFor(() => manager.get(reservedJob.id)?.status === "running");

  const reservedBudget = manager.budgetSummary();
  const reservedStore = await fs.readFile(
    aiVideoJobStorePath(runtimeRoot),
    "utf8",
  );
  assert.equal(reservedBudget.reservedPaidUsd, 0.8);
  assert.equal(reservedBudget.completedPaidUsd, 0);
  assert.equal(reservedBudget.failedPaidUsd, 0);
  assert.equal(reservedBudget.remainingSessionUsd, 9.2);
  assert.ok(!reservedStore.includes(smokeGeminiKey));

  manager.cancel(reservedJob.id);
  await waitFor(() => manager.get(reservedJob.id)?.status === "cancelled");

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: {
          message:
            "RESOURCE_EXHAUSTED: quota exceeded, monthly spending cap reached.",
        },
      }),
      { status: 429 },
    );

  const failedJob = manager.start({
    confirmedCost: true,
    mock: false,
    prompt: "budget smoke quota failure",
    seconds: 8,
  });
  await waitFor(() => manager.get(failedJob.id)?.status === "error");

  const failedBudget = manager.budgetSummary();
  const failedStore = await fs.readFile(
    aiVideoJobStorePath(runtimeRoot),
    "utf8",
  );
  assert.equal(failedBudget.failedPaidUsd, 0.8);
  assert.equal(failedBudget.providerBlocked, true);
  assert.equal(failedBudget.providerBlockReason, "spend-cap");
  assert.ok(manager.hasProviderSpendCapBlock());
  assert.ok(!failedStore.includes(smokeGeminiKey));
  assert.ok(!failedStore.includes("GEMINI_API_KEY"));

  const lowBudgetRefill = autopilotAiRefillRequest({
    budget: failedBudget,
    hasActiveEventRun: false,
    paidProviderAvailable: true,
    request: setAutopilotRequest({
      autopilot_ai_budget_usd: 0.5,
      autopilot_ai_confirmed_cost: true,
      autopilot_continuation_attempt: 2,
      autopilot_current_duration_seconds: 45,
    }),
    run: completedRun(),
    state: createInitialPlayerState([testClip("local-a", 600)]),
  });
  assert.equal(lowBudgetRefill, null);

  const spendCapContinuation = annotateAutopilotAiFallback(
    setAutopilotRequest({
      autopilot_ai_budget_usd: 10,
      autopilot_ai_confirmed_cost: true,
      autopilot_continuation_attempt: 3,
    }),
    {
      budget: failedBudget,
      hasActiveEventRun: false,
      paidProviderAvailable: false,
    },
  );
  assert.equal(
    spendCapContinuation.sourceMetadata.autopilot_block_reason,
    "ai-spend-cap",
  );
  assert.deepEqual(spendCapContinuation.providers, ["local-folder"]);

  const localBudgetContinuation = annotateAutopilotAiFallback(
    setAutopilotRequest({
      autopilot_ai_budget_usd: 1,
      autopilot_ai_budget_baseline_usd: 0,
      autopilot_ai_confirmed_cost: true,
      autopilot_continuation_attempt: 4,
    }),
    {
      budget: {
        ...failedBudget,
        committedOrReservedUsd: 10,
        providerBlockReason: null,
        remainingSessionUsd: 0,
      },
      hasActiveEventRun: false,
      paidProviderAvailable: true,
    },
  );
  assert.equal(
    localBudgetContinuation.sourceMetadata.autopilot_block_reason,
    "ai-budget",
  );
  assert.deepEqual(localBudgetContinuation.providers, ["local-folder"]);

  console.log(
    JSON.stringify(
      {
        ok: true,
        failedPaidUsd: failedBudget.failedPaidUsd,
        localBudgetRefillPaused: lowBudgetRefill === null,
        providerBlockReason: failedBudget.providerBlockReason,
        reservedPaidUsd: reservedBudget.reservedPaidUsd,
        secretPersisted: failedStore.includes(smokeGeminiKey),
        spendCapContinuationProvider: spendCapContinuation.providers?.[0],
      },
      null,
      2,
    ),
  );
} finally {
  globalThis.fetch = originalFetch;

  if (originalGeminiKey === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = originalGeminiKey;
  }

  await fs.rm(runtimeRoot, { force: true, recursive: true });
}

function setAutopilotRequest(metadata) {
  return {
    providers: ["local-folder"],
    sourceMetadata: {
      autopilot_ai_refill_enabled: true,
      operation_scope: "set-autopilot-continuation",
      ...metadata,
    },
    targetCount: 160,
    targetDurationSeconds: 7200,
  };
}

function completedRun() {
  return {
    createdAt: "2026-07-10T12:00:00.000Z",
    id: "curator_budget_smoke",
    providers: ["local-folder"],
    status: "completed",
    style: "techno",
    summary: { ready_asset_ids: [] },
  };
}

function testClip(id, durationSeconds) {
  return {
    assetId: id,
    durationSeconds,
    id,
    providerId: "local-folder",
    source: "provider",
    src: `media://${id}`,
    title: id,
  };
}

function abortableNeverFetch(_url, init) {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;

    if (signal?.aborted) {
      reject(new Error("fetch aborted"));
      return;
    }

    signal?.addEventListener(
      "abort",
      () => reject(new Error("fetch aborted")),
      {
        once: true,
      },
    );
  });
}

async function waitFor(predicate, timeoutMs = 2500) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (predicate()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  throw new Error("Timed out waiting for AI budget smoke state.");
}
