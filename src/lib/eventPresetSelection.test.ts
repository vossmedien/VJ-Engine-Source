import { describe, expect, it } from "vitest";
import { autopilotPresetIdsForTheme } from "./eventPresetSelection";

describe("autopilotPresetIdsForTheme", () => {
  it("maps calm yoga themes to slow visual presets", () => {
    expect(
      autopilotPresetIdsForTheme("yoga and meditation", [
        "slow breath-led flow",
      ]),
    ).toEqual(["yoga", "ambient", "nature"]);
  });

  it("maps rap and hip hop themes without forcing club defaults", () => {
    expect(
      autopilotPresetIdsForTheme("hip hop / rap", ["urban street cypher"]),
    ).toEqual(["rap", "dancer", "crowd"]);
  });

  it("keeps techno themes on dancefloor-oriented presets", () => {
    expect(
      autopilotPresetIdsForTheme("dark industrial techno", ["warehouse"]),
    ).toEqual(["techno", "crowd", "dancer", "club"]);
  });
});
