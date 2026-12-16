import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

type CdpClientModule = {
  isControlDebuggerTarget: (target: unknown) => boolean;
};

let module: CdpClientModule;

beforeAll(async () => {
  module = (await import(
    pathToFileURL(path.resolve(__dirname, "../scripts/electron-cdp-client.mjs"))
      .href
  )) as CdpClientModule;
});

describe("Electron CDP target selection", () => {
  it("accepts a control route before Chromium publishes its page title", () => {
    expect(
      module.isControlDebuggerTarget({
        title: "",
        type: "page",
        url: "file:///app/dist/index.html#/",
      }),
    ).toBe(true);
  });

  it("keeps output renderer routes out of the control probe", () => {
    expect(
      module.isControlDebuggerTarget({
        title: "VJ Engine Output",
        type: "page",
        url: "http://127.0.0.1:49152/?token=redacted#/output",
      }),
    ).toBe(false);
  });
});
