import { describe, expect, it } from "vitest";
import { outputWindowLayout } from "./outputWindowLayout";

describe("outputWindowLayout", () => {
  it("uses a 1080p-equivalent preview on a single Retina display", () => {
    const layout = outputWindowLayout(
      {
        bounds: { height: 1329, width: 2056, x: 0, y: 0 },
        scaleFactor: 2,
        workArea: { height: 1290, width: 2056, x: 0, y: 39 },
      } as never,
      1,
    );

    expect(layout).toEqual({
      bounds: { height: 540, width: 960, x: 548, y: 414 },
      fullscreen: false,
    });
  });

  it("uses the complete selected display when a projector is connected", () => {
    const bounds = { height: 1080, width: 1920, x: 2056, y: 0 };

    expect(
      outputWindowLayout(
        {
          bounds,
          scaleFactor: 1,
          workArea: bounds,
        } as never,
        2,
      ),
    ).toEqual({ bounds, fullscreen: true });
  });
});
