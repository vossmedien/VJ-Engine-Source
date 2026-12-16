import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useReactCommitProbe } from "./useReactCommitProbe";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("useReactCommitProbe", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    delete window.__vjPerformanceProbe;
    root = null;
    container = null;
  });

  it("registers mounted surfaces when a probe starts and counts later commits", () => {
    act(() => root?.render(<Harness value={1} />));
    window.__vjPerformanceProbe = {
      reactCommits: { bySurface: {}, registeredSurfaces: [], total: 0 },
    };
    act(() => window.dispatchEvent(new Event("vj-performance-probe-start")));
    const commits = window.__vjPerformanceProbe.reactCommits;
    if (!commits) throw new Error("React commit probe was not registered");
    expect(commits.registeredSurfaces).toEqual(["test-surface"]);

    act(() => root?.render(<Harness value={2} />));
    expect(commits).toMatchObject({
      bySurface: { "test-surface": 1 },
      total: 1,
    });
  });
});

function Harness({ value }: { value: number }) {
  useReactCommitProbe("test-surface");
  return <span>{value}</span>;
}

function reactActEnvironment(): typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
} {
  return globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
}
