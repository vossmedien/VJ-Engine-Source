import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { en } from "../i18n/en";
import { providerDisplayLabel } from "./providerDisplayLabel";

describe("providerDisplayLabel", () => {
  it("localizes common provider names", () => {
    expect(providerDisplayLabel("ai-google", de)).toBe("Google KI");
    expect(providerDisplayLabel("ai-google", en)).toBe("Google AI");
    expect(providerDisplayLabel("local-folder", de)).toBe("Lokal");
    expect(providerDisplayLabel("local-folder", en)).toBe("Local");
  });

  it("keeps unknown provider ids visible", () => {
    expect(providerDisplayLabel("custom-provider", de)).toBe("custom-provider");
  });
});
