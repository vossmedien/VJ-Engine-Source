import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { QueueResetDialog } from "./QueueResetDialog";

describe("QueueResetDialog", () => {
  it("renders a non-native confirmation for starting a new session", () => {
    const markup = renderToStaticMarkup(
      <QueueResetDialog messages={de} onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain('tabindex="-1"');
    expect(markup).toContain(de.queue.newSession);
    expect(markup).toContain(de.queue.newSessionConfirm);
    expect(markup).toContain(de.queue.cancel);
  });
});
