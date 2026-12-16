import type { App } from "electron";

export function configureMainCommandLine(app: App): void {
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
  app.commandLine.appendSwitch("enable-usermedia-screen-capturing");

  if (process.env.VJ_ENGINE_FORCE_LEGACY_SYSTEM_AUDIO === "1") {
    app.commandLine.appendSwitch(
      "disable-features",
      "MacCatapLoopbackAudioForScreenShare",
    );
  }

  const remoteDebuggingPort = process.env.VJ_ENGINE_REMOTE_DEBUGGING_PORT;

  if (remoteDebuggingPort && /^\d{2,5}$/.test(remoteDebuggingPort)) {
    app.commandLine.appendSwitch("remote-debugging-port", remoteDebuggingPort);
  }
}
