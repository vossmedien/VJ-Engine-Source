import { describe, expect, it } from "vitest";
import {
  currentRemoteClientBuildId,
  remoteBuildReloadUrl,
  shouldReloadRemoteBuild,
} from "./remoteBuildReload";

describe("remote build reload", () => {
  it("reads the currently loaded hashed renderer script", () => {
    const documentRef = document.implementation.createHTMLDocument("remote");
    const script = documentRef.createElement("script");
    script.src = "http://127.0.0.1:5188/assets/index-old.js";
    documentRef.head.append(script);

    expect(currentRemoteClientBuildId(documentRef)).toBe("index-old.js");
  });

  it("does not reload dev clients without hashed assets", () => {
    expect(shouldReloadRemoteBuild("dev", "index-new.js")).toBe(false);
  });

  it("reloads when the server advertises another renderer build", () => {
    expect(shouldReloadRemoteBuild("index-old.js", "index-new.js")).toBe(true);
    expect(shouldReloadRemoteBuild("index-new.js", "index-new.js")).toBe(false);
  });

  it("preserves token and route while changing the cache-bust parameter", () => {
    const url = remoteBuildReloadUrl(
      "http://127.0.0.1:5188/?token=abc&v=old#/remote",
      "index-new.js",
    );

    expect(url).toBe("http://127.0.0.1:5188/?token=abc&v=index-new.js#/remote");
  });
});
