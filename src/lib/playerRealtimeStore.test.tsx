import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createInitialPlayerState } from "./player";
import {
  createPlayerRealtimeStore,
  usePlayerRealtimeStore,
} from "./playerRealtimeStore";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("player realtime store", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it("publishes each player snapshot atomically to subscribed consumers", () => {
    const initial = createInitialPlayerState([]);
    const store = createPlayerRealtimeStore(initial);
    let renders = 0;

    function Consumer() {
      const state = usePlayerRealtimeStore(store);
      renders += 1;
      return (
        <span>{`${state.activeLayer}:${state.visual.frame.beatIndex}`}</span>
      );
    }

    act(() => root?.render(<Consumer />));
    expect(container?.textContent).toBe("A:0");
    expect(renders).toBe(1);

    act(() => store.set(initial));
    expect(renders).toBe(1);

    act(() =>
      store.set({
        ...initial,
        activeLayer: "B",
        visual: {
          ...initial.visual,
          frame: { ...initial.visual.frame, beatIndex: 12 },
        },
      }),
    );
    expect(container?.textContent).toBe("B:12");
    expect(renders).toBe(2);
  });
});

function reactActEnvironment(): typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
} {
  return globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
}
