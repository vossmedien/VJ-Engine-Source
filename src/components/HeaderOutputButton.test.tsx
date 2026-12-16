import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { HeaderOutputButton } from "./HeaderOutputButton";

describe("HeaderOutputButton", () => {
  it("opens the output when it is closed", () => {
    const markup = renderToStaticMarkup(
      <HeaderOutputButton
        closeOutput={vi.fn()}
        messages={de}
        openOutput={vi.fn()}
        outputOpen={false}
        selectedDisplayId={1}
      />,
    );

    expect(markup).toContain("icon-button primary");
    expect(markup).toContain(de.controls.openOutput);
  });

  it("closes the output when it is already open", () => {
    const markup = renderToStaticMarkup(
      <HeaderOutputButton
        closeOutput={vi.fn()}
        messages={de}
        openOutput={vi.fn()}
        outputOpen={true}
        selectedDisplayId={1}
      />,
    );

    expect(markup).toContain("icon-button danger");
    expect(markup).toContain(de.controls.closeOutput);
  });
});
