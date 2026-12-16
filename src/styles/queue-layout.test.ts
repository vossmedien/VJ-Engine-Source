import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stylesCssPath = path.resolve(process.cwd(), "src/styles.css");
const workspaceCssPath = path.resolve(
  process.cwd(),
  "src/styles/control-workspace.css",
);
const remoteQueueCssPath = path.resolve(
  process.cwd(),
  "src/styles/remote-queue.css",
);
const queueCssPath = path.resolve(process.cwd(), "src/styles/queue.css");

describe("queue list layout CSS", () => {
  it("keeps desktop playlist rows at their intrinsic height", () => {
    const css = fs.readFileSync(stylesCssPath, "utf8");
    const workspaceCss = fs.readFileSync(workspaceCssPath, "utf8");

    expect(css).toContain(".clip-list {\n  display: flex;");
    expect(css).toContain("flex-direction: column;");
    expect(css).toContain("justify-content: flex-start;");
    expect(css).toContain(".clip-list > * {");
    expect(css).toContain("box-sizing: border-box;");
    expect(css).toContain("flex: 0 0 auto;");
    expect(css).toContain("width: 100%;");
    expect(workspaceCss).toContain(
      '.workspace-shell[data-active-workspace="live"] .clip-list {',
    );
    expect(workspaceCss).toContain("justify-content: flex-start;");
    expect(workspaceCss).toContain(
      '.workspace-shell[data-active-workspace="live"] .clip-list > * {\n  align-self: stretch;',
    );
    expect(workspaceCss).not.toContain(
      '.workspace-shell[data-active-workspace="live"] .clip-list > * {\n  align-self: start;',
    );
    expect(workspaceCss).not.toContain("grid-auto-rows: min-content;");
  });

  it("keeps phone playlist rows packed at the top", () => {
    const css = fs.readFileSync(remoteQueueCssPath, "utf8");

    expect(css).toContain(".remote-queue-list {");
    expect(css).toContain("align-content: start;");
    expect(css).toContain("align-items: start;");
    expect(css).toContain("grid-auto-rows: max-content;");
    expect(css).toContain(".remote-queue-list > * {\n  align-self: start;");
  });

  it("lets Cmd+W override hovered playlist previews", () => {
    const css = fs.readFileSync(queueCssPath, "utf8");

    expect(css).toContain(
      ".clip-previews-suppressed .clip-preview:hover .clip-preview-popover,",
    );
    expect(css).toContain(
      ".clip-previews-suppressed .clip-preview:focus-within .clip-preview-popover",
    );
  });

  it("protects playlist metadata width and wraps actions below it", () => {
    const queueCss = fs.readFileSync(queueCssPath, "utf8");
    const workspaceCss = fs.readFileSync(workspaceCssPath, "utf8");

    expect(workspaceCss).toContain(
      "grid-template-columns: 96px minmax(500px, 1.2fr) minmax(390px, 0.8fr);",
    );
    expect(workspaceCss).toContain("container-name: live-playlist;");
    expect(queueCss).toContain("@container live-playlist (max-width: 560px)");
    expect(queueCss).toContain('"select drag thumb details preview"');
    expect(queueCss).toContain('". . thumb actions actions"');
  });
});
