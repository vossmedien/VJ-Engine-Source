import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { demoClips } from "../data/demoClips";
import { createInitialPlayerState } from "../lib/player";
import type { PlayerState } from "../lib/player";
import { RemoteSystemPanel } from "./RemoteSystemPanel";

describe("RemoteSystemPanel", () => {
  it("exposes the language switcher in the phone system view", () => {
    const markup = renderToStaticMarkup(
      <RemoteSystemPanel
        displays={[fakeDisplay(1)]}
        locale="de"
        messages={de}
        outputDisplayId={1}
        playerState={createInitialPlayerState(demoClips)}
        token="remote-token"
        isCommandPending={() => false}
        onCommand={vi.fn()}
        onLocaleChange={vi.fn()}
        onOutputDisplayChange={vi.fn()}
      />,
    );

    expect(markup).toContain(de.app.languageLabel);
    expect(markup).toContain(de.language.de);
    expect(markup).toContain(de.language.en);
    expect(markup).toContain("remote-system-language");
  });

  it("shows the output display picker in the phone system view", () => {
    const markup = renderToStaticMarkup(
      <RemoteSystemPanel
        displays={[fakeDisplay(1), fakeDisplay(2, "Display 2")]}
        locale="de"
        messages={de}
        outputDisplayId={2}
        playerState={createInitialPlayerState(demoClips)}
        token="remote-token"
        isCommandPending={() => false}
        onCommand={vi.fn()}
        onLocaleChange={vi.fn()}
        onOutputDisplayChange={vi.fn()}
      />,
    );

    expect(markup).toContain(de.runtime.outputDisplay);
    expect(markup).toContain("remote-system-display");
    expect(markup).toContain("Display 2 · 1920x1080");
    expect(markup).toContain('value="2"');
  });

  it("keeps output status and display selection but no duplicate output action", () => {
    const markup = renderToStaticMarkup(
      <RemoteSystemPanel
        displays={[fakeDisplay(1), fakeDisplay(2, "Display 2")]}
        locale="de"
        messages={de}
        outputDisplayId={2}
        playerState={stateWithOutputOpen()}
        token="remote-token"
        isCommandPending={() => false}
        onCommand={vi.fn()}
        onLocaleChange={vi.fn()}
        onOutputDisplayChange={vi.fn()}
      />,
    );

    expect(markup).not.toContain(de.remote.actions.focusOutput);
    expect(markup).not.toContain(de.remote.actions.closeOutput);
    expect(markup).toContain(de.remote.outputOpen);
  });

  it("turns hardening warnings into actionable phone guidance", () => {
    const markup = renderToStaticMarkup(
      <RemoteSystemPanel
        displays={[fakeDisplay(1)]}
        locale="de"
        messages={de}
        outputDisplayId={1}
        playerState={stateWithOutputWarning()}
        token="remote-token"
        isCommandPending={() => false}
        onCommand={vi.fn()}
        onLocaleChange={vi.fn()}
        onOutputDisplayChange={vi.fn()}
      />,
    );

    expect(markup).toContain(de.hardening.nextAction);
    expect(markup).toContain(de.hardening.outputWindowClosed);
    expect(markup).not.toContain(de.remote.actions.openOutput);
    expect(markup).toContain("remote-system-action-item warn");
  });

  it("adds worker error actions to phone system guidance", () => {
    const markup = renderToStaticMarkup(
      <RemoteSystemPanel
        displays={[fakeDisplay(1)]}
        locale="de"
        messages={de}
        outputDisplayId={1}
        playerState={stateWithWorkerWarning()}
        token="remote-token"
        isCommandPending={() => false}
        onCommand={vi.fn()}
        onLocaleChange={vi.fn()}
        onOutputDisplayChange={vi.fn()}
      />,
    );

    expect(markup).toContain(de.hardening.workerJobsFailed);
    expect(markup).toContain(de.hardening.workerJobsDetails);
    expect(markup).toContain(de.hardening.workerJobsAcknowledge);
  });

  it("keeps actionable system status above secondary phone settings", () => {
    const markup = renderToStaticMarkup(
      <RemoteSystemPanel
        displays={[fakeDisplay(1)]}
        locale="de"
        messages={de}
        outputDisplayId={1}
        playerState={stateWithOutputWarning()}
        token="remote-token"
        isCommandPending={() => false}
        onCommand={vi.fn()}
        onLocaleChange={vi.fn()}
        onOutputDisplayChange={vi.fn()}
      />,
    );

    const systemStatusIndex = markup.indexOf(de.hardening.title);

    expect(systemStatusIndex).toBeGreaterThan(-1);
    expect(systemStatusIndex).toBeLessThan(
      markup.indexOf(de.operations.activeOperations),
    );
    expect(systemStatusIndex).toBeLessThan(markup.indexOf(de.remote.output));
    expect(systemStatusIndex).toBeLessThan(markup.indexOf(de.remote.providers));
    expect(systemStatusIndex).toBeLessThan(
      markup.indexOf(de.app.languageLabel),
    );
  });
});

function fakeDisplay(id: number, label = "Display 1"): DisplayInfo {
  return {
    height: 1080,
    id,
    label,
    primary: id === 1,
    width: 1920,
    x: 0,
    y: 0,
  };
}

function stateWithOutputWarning(): PlayerState {
  const state = createInitialPlayerState(demoClips);

  return {
    ...state,
    hardening: {
      ...state.hardening,
      health: {
        ...state.hardening.health,
        issues: [
          {
            id: "output-window-closed",
            level: "warn",
            message: "Fullscreen output window is closed.",
          },
        ],
      },
    },
  };
}

function stateWithOutputOpen(): PlayerState {
  const state = createInitialPlayerState(demoClips);

  return {
    ...state,
    outputOpen: true,
  };
}

function stateWithWorkerWarning(): PlayerState {
  const state = createInitialPlayerState(demoClips);

  return {
    ...state,
    hardening: {
      ...state.hardening,
      health: {
        ...state.hardening.health,
        issues: [
          {
            id: "worker-error-jobs",
            level: "warn",
            message: "2 worker job(s) ended with errors.",
          },
        ],
      },
    },
  };
}
