import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readStyle(file: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
}

describe("UI accessibility CSS", () => {
  it("honors reduced-motion preferences globally", () => {
    const css = readStyle("src/styles.css");

    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("animation-duration: 0.01ms !important;");
    expect(css).toContain("animation-iteration-count: 1 !important;");
    expect(css).toContain("transition-duration: 0.01ms !important;");
  });

  it("keeps mobile remote controls and checkbox labels at least 44px", () => {
    const mobileCss = readStyle("src/styles/remote-mobile.css");
    const remoteFormsCss = readStyle("src/styles/remote-forms.css");
    const queueCss = readStyle("src/styles/remote-queue.css");
    const eventSetCss = readStyle("src/styles/remote-event-sets.css");

    expect(mobileCss).toContain("min-height: 44px !important;");
    expect(remoteFormsCss).toMatch(
      /\.remote-toggle\s*\{[^}]*min-height: 44px;/s,
    );
    expect(queueCss).toMatch(
      /\.remote-queue-select\s*\{[^}]*width: 44px;[^}]*height: 44px;/s,
    );
    expect(eventSetCss).toMatch(
      /\.remote-event-set-check\s*\{[^}]*min-height: 44px;/s,
    );
  });
});
