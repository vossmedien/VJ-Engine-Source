import { beforeAll, describe, expect, it } from "vitest";

type NetworkSmokeHelpers = {
  nextNetworkStepTargetDuration: (input: {
    coverageBeforeSeconds: number;
    secondsPerProvider: number;
    targetDurationSeconds: number;
  }) => number;
  providerStepMadeCoverageProgress: (
    stepReport: Record<string, unknown>,
  ) => boolean;
  shouldDemoteExhaustedProvider: (input: {
    activeProviderIds: string[];
    provenProviderIds: Set<string>;
    stepReport: Record<string, unknown>;
  }) => boolean;
};

let helpers: NetworkSmokeHelpers;

beforeAll(async () => {
  // @ts-expect-error The smoke helper is intentionally plain ESM JavaScript.
  helpers = await import("../scripts/network-smoke-helpers.mjs");
});

describe("network smoke provider rotation", () => {
  it("keeps fractional coverage so exact clip duration does not create a fake gap", () => {
    expect(
      helpers.nextNetworkStepTargetDuration({
        coverageBeforeSeconds: 347.07,
        secondsPerProvider: 45,
        targetDurationSeconds: 7200,
      }),
    ).toBeCloseTo(392.07, 8);
    expect(
      helpers.nextNetworkStepTargetDuration({
        coverageBeforeSeconds: 7180.5,
        secondsPerProvider: 45,
        targetDurationSeconds: 7200,
      }),
    ).toBe(7200);
  });

  it("recognizes asynchronous playlist coverage even without added clip ids", () => {
    expect(
      helpers.providerStepMadeCoverageProgress({
        addedClipIds: [],
        coverageAfterSeconds: 239.43,
        coverageBeforeSeconds: 194.43,
        noYield: true,
      }),
    ).toBe(true);
  });

  it("demotes a proven exhausted provider while alternatives remain", () => {
    expect(
      helpers.shouldDemoteExhaustedProvider({
        activeProviderIds: ["youtube", "pexels", "pixabay"],
        provenProviderIds: new Set(["youtube", "pexels", "pixabay"]),
        stepReport: {
          coverageAfterSeconds: 329.43,
          coverageBeforeSeconds: 329.43,
          noYield: true,
          providerId: "pixabay",
        },
      }),
    ).toBe(true);
  });

  it("keeps unproven, progressing, and sole providers eligible", () => {
    const base = {
      coverageAfterSeconds: 329.43,
      coverageBeforeSeconds: 329.43,
      noYield: true,
      providerId: "pixabay",
    };

    expect(
      helpers.shouldDemoteExhaustedProvider({
        activeProviderIds: ["youtube", "pixabay"],
        provenProviderIds: new Set(["youtube"]),
        stepReport: base,
      }),
    ).toBe(false);
    expect(
      helpers.shouldDemoteExhaustedProvider({
        activeProviderIds: ["youtube", "pixabay"],
        provenProviderIds: new Set(["pixabay"]),
        stepReport: { ...base, coverageAfterSeconds: 374.43 },
      }),
    ).toBe(false);
    expect(
      helpers.shouldDemoteExhaustedProvider({
        activeProviderIds: ["pixabay"],
        provenProviderIds: new Set(["pixabay"]),
        stepReport: base,
      }),
    ).toBe(false);
  });
});
