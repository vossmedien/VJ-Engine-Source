import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { controlOutputAction } from "./controlOutputAction";

describe("controlOutputAction", () => {
  it("opens the output when the output window is closed", () => {
    const action = controlOutputAction(de.controls, false);

    expect(action.label).toBe(de.controls.openOutput);
    expect(action.icon).toBe("open");
    expect(action.className).toBe("rail-button");
  });

  it("closes the output when the output window is open", () => {
    const action = controlOutputAction(de.controls, true);

    expect(action.label).toBe(de.controls.closeOutput);
    expect(action.icon).toBe("close");
    expect(action.className).toBe("rail-button danger");
  });
});
