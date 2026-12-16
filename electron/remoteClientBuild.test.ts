import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildRemoteUrl,
  remoteClientBuildIdFromHtml,
  resolveRemoteClientBuildId,
} from "./remoteClientBuild";

describe("remote client build helpers", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    for (const root of tempRoots.splice(0)) {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("reads the hashed Vite entry asset from index.html", () => {
    const html = [
      '<link rel="stylesheet" href="./assets/index-C8.css">',
      '<script type="module" src="./assets/index-CW37bH_s.js"></script>',
    ].join("");

    expect(remoteClientBuildIdFromHtml(html)).toBe("index-CW37bH_s.js");
  });

  it("adds the build id to remote URLs as a cache buster", () => {
    expect(
      buildRemoteUrl("127.0.0.1", 5188, "remote-token", "index-app.js"),
    ).toBe("http://127.0.0.1:5188/?token=remote-token&v=index-app.js#/remote");
  });

  it("falls back to index mtime when no hashed asset exists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-client-build-"));
    tempRoots.push(root);
    fs.writeFileSync(path.join(root, "index.html"), "<main>Remote</main>");

    expect(resolveRemoteClientBuildId(root)).toMatch(/^mtime-\d+$/);
  });
});
