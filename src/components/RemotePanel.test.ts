import { describe, expect, it } from "vitest";
import { withRemoteLocale } from "./remoteUrl";

describe("withRemoteLocale", () => {
  it("adds the selected locale without changing the remote route", () => {
    expect(
      withRemoteLocale(
        "http://127.0.0.1:5188/?token=remote-token&v=index.js#/remote",
        "de",
      ),
    ).toBe(
      "http://127.0.0.1:5188/?token=remote-token&v=index.js&locale=de#/remote",
    );
  });

  it("leaves invalid URLs unchanged", () => {
    expect(withRemoteLocale("", "en")).toBe("");
    expect(withRemoteLocale("not a url", "en")).toBe("not a url");
  });
});
