import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import {
  buildRemoteAutopilotSourceSummary,
  defaultRemoteAutopilotProviderIds,
} from "./remoteAutopilotSources";

describe("buildRemoteAutopilotSourceSummary", () => {
  it("defaults to every configured discovery provider", () => {
    expect(
      defaultRemoteAutopilotProviderIds(
        ["youtube", "pexels", "pixabay", "local-folder"],
        [
          fakeProvider({ id: "youtube", name: "YouTube" }),
          fakeProvider({ id: "pexels", kind: "stock", name: "Pexels" }),
          fakeProvider({
            configured: false,
            id: "pixabay",
            kind: "stock",
            name: "Pixabay",
          }),
          fakeProvider({
            id: "local-folder",
            kind: "local",
            name: "Local Folder",
          }),
        ],
      ),
    ).toEqual(["youtube", "pexels", "local-folder"]);
  });

  it("lists only configured selected discovery providers", () => {
    const summary = buildRemoteAutopilotSourceSummary({
      aiActive: false,
      discoveryProviders: [
        fakeProvider({ id: "youtube", name: "YouTube" }),
        fakeProvider({
          configured: false,
          id: "pexels",
          name: "Pexels",
        }),
      ],
      messages: de,
      selectedProviderIds: ["youtube", "pexels"],
    });

    expect(summary).toBe("YouTube");
  });

  it("includes Google AI only when it is active", () => {
    const summary = buildRemoteAutopilotSourceSummary({
      aiActive: true,
      discoveryProviders: [fakeProvider({ id: "youtube", name: "YouTube" })],
      messages: de,
      selectedProviderIds: ["youtube"],
    });

    expect(summary).toBe(`YouTube, ${de.operations.autopilotAiSource}`);
  });

  it("uses an explicit empty state when no source is usable", () => {
    const summary = buildRemoteAutopilotSourceSummary({
      aiActive: false,
      discoveryProviders: [
        fakeProvider({
          configured: false,
          id: "youtube",
          name: "YouTube",
        }),
      ],
      messages: de,
      selectedProviderIds: ["youtube"],
    });

    expect(summary).toBe(de.operations.autopilotNoSources);
  });
});

function fakeProvider(
  overrides: Partial<ProviderOpsStatus> = {},
): ProviderOpsStatus {
  return {
    configured: true,
    enabledByDefault: false,
    id: "youtube",
    kind: "network",
    name: "YouTube",
    requiresKey: false,
    ...overrides,
  };
}
