import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { RemoteOperationsCancelAllButton } from "./RemoteOperationsStatus";

describe("RemoteOperationsCancelAllButton", () => {
  it("shows the normal cancel-all action", () => {
    const markup = renderToStaticMarkup(
      <RemoteOperationsCancelAllButton
        cancelling={false}
        messages={de}
        onClick={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.cancelAllRuns);
    expect(markup).toContain('aria-busy="false"');
    expect(markup).not.toContain(de.operations.cancelAllRunsPending);
  });

  it("shows the pending cancel-all action while stopping operations", () => {
    const markup = renderToStaticMarkup(
      <RemoteOperationsCancelAllButton
        cancelling
        messages={de}
        onClick={() => undefined}
      />,
    );

    expect(markup).toContain(de.operations.cancelAllRunsPending);
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain("disabled");
    expect(markup).not.toContain(de.operations.cancelAllRuns);
  });
});
