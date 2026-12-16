import { describe, expect, it } from "vitest";
import { de } from "./de";
import { en } from "./en";
import { readInitialLocale, translateRuntimeText } from "./index";

describe("runtime i18n", () => {
  it("translates static runtime messages", () => {
    expect(translateRuntimeText("Playback started.", de)).toBe(
      "Playback gestartet.",
    );
    expect(translateRuntimeText("Playback started.", en)).toBe(
      "Playback started.",
    );
  });

  it("translates parameterized scheduler and beat-clock messages", () => {
    expect(
      translateRuntimeText("Scheduler switched to Neon Grid A on beat 16.", de),
    ).toBe("Scheduler wechselte zu Neon Grid A auf Beat 16.");

    expect(translateRuntimeText("BPM locked at 124.", de)).toBe(
      "BPM bei 124 gelockt.",
    );
    expect(translateRuntimeText("Visual offset set to -35ms.", de)).toBe(
      "Visual-Offset auf -35ms gesetzt.",
    );
  });

  it("keeps unknown runtime errors unchanged", () => {
    expect(translateRuntimeText("NotAllowedError: user denied", de)).toBe(
      "NotAllowedError: user denied",
    );
  });

  it("prefers an explicit URL locale for remote links", () => {
    localStorage.setItem("vj-engine.locale", "en");
    window.history.replaceState(null, "", "/?locale=de#/remote");

    expect(readInitialLocale()).toBe("de");
    expect(localStorage.getItem("vj-engine.locale")).toBe("de");
  });

  it("uses German labels for media and library surfaces", () => {
    expect(de.library.title).toBe("Bibliothek");
    expect(de.library.search).toBe("Bibliothek durchsuchen");
    expect(de.queue.source.library).toBe("Bibliothek");
    expect(de.remote.libraryClips).toBe("In Bibliothek");
    expect(de.remote.tabs.queue).toBe("Medien");
    expect(de.remote.discovery).toBe("Discovery");
    expect(de.remote.discoveryStates.idle).toBe("Bereit");
    expect(de.operations.cancelRunPending).toBe("Bricht ab");
    expect(de.operations.cancelAllRunsPending).toBe("Stoppt alle");
    expect(de.operations.autopilotFreeCostLabel).toBe("Testmodus");
    expect(de.operations.autopilotFreeCostValue).toBe("Kostenfrei");
    expect(de.remote.noCurrentClip).toBe("Keine echten Clips geladen");
  });
});
