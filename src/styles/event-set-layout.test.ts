import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const eventSetCssPath = path.resolve(
  process.cwd(),
  "src/styles/event-sets.css",
);
const workspaceCssPath = path.resolve(
  process.cwd(),
  "src/styles/control-workspace.css",
);

describe("event set workspace layout CSS", () => {
  it("keeps all desktop workspaces in one navigation row", () => {
    const css = fs.readFileSync(workspaceCssPath, "utf8");

    expect(css).toContain("grid-template-columns: repeat(7, minmax(0, 1fr));");
    expect(css).toContain(
      "grid-template-columns: repeat(4, minmax(138px, 1fr));",
    );
  });

  it("uses a compact disconnected state and stable connected grid", () => {
    const css = fs.readFileSync(eventSetCssPath, "utf8");
    const workspaceCss = fs.readFileSync(workspaceCssPath, "utf8");

    expect(css).toContain(
      ".event-set-panel.is-disconnected .event-set-connection {",
    );
    expect(css).toContain(
      "grid-template-columns: minmax(250px, 0.7fr) minmax(0, 1.3fr);",
    );
    expect(css).toContain(".event-set-preparation {");
    expect(css).toContain("grid-column: 1 / -1;");
    expect(css).toContain(
      "grid-template-columns: repeat(2, minmax(0, 1fr)) auto auto;",
    );
    expect(workspaceCss).toContain(
      '.workspace-shell[data-active-workspace="sets"] .command-rail {\n  display: none;',
    );
    expect(workspaceCss).toContain('grid-template-areas: "sets";');
  });
});
