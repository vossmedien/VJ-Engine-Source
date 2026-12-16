import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTOPILOT_REJECT_TERMS,
  parseTerms,
} from "./operationConstants";

describe("operationConstants", () => {
  it("keeps enough reject terms for autopilot discovery", () => {
    const terms = parseTerms(DEFAULT_AUTOPILOT_REJECT_TERMS);

    expect(terms).toContain("music video");
    expect(terms).toContain("free entry for ladies");
    expect(terms).toContain("must go night club");
    expect(terms.length).toBeGreaterThan(16);
    expect(terms.length).toBeLessThanOrEqual(32);
  });
});
