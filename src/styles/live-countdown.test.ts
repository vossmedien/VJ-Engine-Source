import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(process.cwd(), "src/styles/live-countdown.css");

describe("live countdown CSS", () => {
  it("keeps inactive shuffle neutral and active shuffle highlighted", () => {
    const css = fs.readFileSync(cssPath, "utf8");

    expect(css).toContain(".live-countdown button {");
    expect(css).toContain("background: #202224;");
    expect(css).toContain(".live-countdown button.active {");
    expect(css).toContain("background: #77e7ba;");
  });
});
