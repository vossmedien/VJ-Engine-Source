import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteEventSetPanel } from "./RemoteEventSetPanel";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root && container) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe("RemoteEventSetPanel", () => {
  it("steps through an offline Event Set", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: status(1) }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await mount(
      <RemoteEventSetPanel
        locale="de"
        status={status(0)}
        token="remote-token"
      />,
    );

    await clickButton("Vor");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/event-sets/step?token=remote-token",
      expect.objectContaining({ body: JSON.stringify({ delta: 1 }) }),
    );
    expect(container?.textContent).toContain("Second Track");
  });

  it("does not enable AI preparation before cost confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await mount(
      <RemoteEventSetPanel
        locale="de"
        status={status(0)}
        token="remote-token"
      />,
    );

    await clickInput("Google KI zulassen");
    await changeInput("KI-Budget (USD)", "5");
    expect(button("Visuals vorbereiten").disabled).toBe(true);
    await clickInput("Kosten ausdrücklich bestätigen");
    expect(button("Visuals vorbereiten").disabled).toBe(false);
  });
});

async function mount(element: React.ReactNode): Promise<void> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
    await Promise.resolve();
  });
}
async function clickButton(label: string): Promise<void> {
  await act(async () => {
    button(label).click();
    await Promise.resolve();
    await Promise.resolve();
  });
}
async function clickInput(label: string): Promise<void> {
  await act(async () => input(label).click());
}
async function changeInput(label: string, value: string): Promise<void> {
  await act(async () => {
    const element = input(label);
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
function button(label: string): HTMLButtonElement {
  const result = [...(container?.querySelectorAll("button") ?? [])].find(
    (element) =>
      element.textContent?.includes(label) || element.title === label,
  );
  if (!(result instanceof HTMLButtonElement))
    throw new Error(`button not found: ${label}`);
  return result;
}
function input(label: string): HTMLInputElement {
  const owner = [...(container?.querySelectorAll("label") ?? [])].find(
    (element) => element.textContent?.includes(label),
  );
  const result = owner?.querySelector("input");
  if (!(result instanceof HTMLInputElement))
    throw new Error(`input not found: ${label}`);
  return result;
}

function status(position: number): EventSetRuntimeStatus {
  const current =
    position === 0
      ? { title: "First Track", artist: "Artist One", position: 0 }
      : { title: "Second Track", artist: "Artist Two", position: 1 };
  return {
    connection: {
      connected: true,
      baseUrl: "https://curator.example",
      deviceId: "device_one",
      deviceName: "Test Mac",
      scopes: ["event-sets:read"],
      spotifyLiveEnabled: false,
    },
    sets: [
      {
        id: "set_one",
        title: "Party Set",
        activeVersionId: "version_one",
        latestVersionId: "version_one",
        latestVersionNumber: 1,
        trackCount: 2,
        contentHash: "hash",
        syncedAt: "2026-07-14T10:00:00.000Z",
      },
    ],
    state: {
      activeEventSetId: "set_one",
      activeVersionId: "version_one",
      manualPosition: position,
      mode: "manual",
    },
    current: {
      canonicalTrackId: `track_${position}`,
      eventSetTrackId: `set_track_${position}`,
      matchQuality: "manual",
      source: "event-set",
      ...current,
    },
    next: null,
    preparation: null,
    staleVersion: false,
    liveUpdatedAt: null,
    remainingTrackMs: null,
    error: null,
    updatedAt: `2026-07-14T10:00:0${position}.000Z`,
  };
}
