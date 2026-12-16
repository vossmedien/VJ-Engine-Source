import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { LiveOutputControls } from "./LiveOutputControls";

describe("LiveOutputControls", () => {
  it("keeps display selection in the cockpit without duplicating the header output action", () => {
    const markup = renderToStaticMarkup(
      <LiveOutputControls
        displays={[
          { id: 1, label: "LG TV", width: 3840, height: 2160 },
          { id: 2, label: "MacBook", width: 3024, height: 1964 },
        ]}
        messages={de}
        selectedDisplayId={1}
        onSelectedDisplayChange={vi.fn()}
      />,
    );

    expect(markup).toContain(de.runtime.outputDisplay);
    expect(markup).toContain("LG TV");
    expect(markup).not.toContain(de.controls.openOutput);
    expect(markup).not.toContain(de.controls.closeOutput);
    expect(markup).not.toContain("<button");
  });
});
