import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(process.cwd(), "src/styles/remote-mobile.css");
const remoteFormsCssPath = path.resolve(
  process.cwd(),
  "src/styles/remote-forms.css",
);

describe("remote mobile CSS", () => {
  it("keeps the phone section navigation reachable as a bottom bar", () => {
    const css = fs.readFileSync(cssPath, "utf8");
    const shellRule = css.match(/\.remote-shell\s*\{([^}]*)\}/s)?.[1] ?? "";
    const appRule = css.match(/\.remote-app\s*\{([^}]*)\}/s)?.[1] ?? "";

    expect(css).toContain(".remote-tabs");
    expect(css).toContain("position: fixed;");
    expect(css).toContain("bottom: max(10px, env(safe-area-inset-bottom));");
    expect(css).toContain("width: min(calc(100% - 20px), 520px);");
    expect(css).toContain("calc(108px + env(safe-area-inset-bottom))");
    expect(css).toContain("min-height: 44px !important;");
    expect(css).toContain("bottom: calc(88px + env(safe-area-inset-bottom));");
    expect(css).toContain("grid-auto-rows: min-content;");
    expect(css).toContain(".remote-tab strong");
    expect(css).toContain("border-radius: 999px;");
    expect(shellRule).toContain("height: 100dvh;");
    expect(shellRule).toContain("overflow: hidden;");
    expect(shellRule).toContain("calc(108px + env(safe-area-inset-bottom))");
    expect(appRule).toContain("height: 100%;");
    expect(appRule).toContain("overflow-x: hidden;");
    expect(appRule).toContain("overflow-y: auto;");
  });

  it("keeps 320px navigation labels readable and range targets touch-sized", () => {
    const css = fs.readFileSync(cssPath, "utf8");
    const remoteFormsCss = fs.readFileSync(remoteFormsCssPath, "utf8");
    const labelRule = css.match(/\.remote-tab span\s*\{([^}]*)\}/s)?.[1] ?? "";
    const compactLabelRule =
      css.match(
        /@media \(max-width: 360px\)[\s\S]*?\.remote-tab span\s*\{([^}]*)\}/,
      )?.[1] ?? "";

    expect(labelRule).toContain("overflow: visible;");
    expect(labelRule).toContain("overflow-wrap: anywhere;");
    expect(labelRule).toContain("text-overflow: clip;");
    expect(labelRule).toContain("white-space: normal;");
    expect(compactLabelRule).toContain("overflow-wrap: normal;");
    expect(compactLabelRule).toContain("white-space: nowrap;");
    expect(remoteFormsCss).toMatch(
      /.remote-range input\[type="range"\]\s*\{[^}]*min-height: 44px;/s,
    );
    expect(css).toMatch(
      /@media \(max-width: 360px\) and \(max-height: 650px\)[\s\S]*?\.remote-now-metrics \.remote-stat:nth-child\(3\)\s*\{[^}]*display: none;/,
    );
  });
});
