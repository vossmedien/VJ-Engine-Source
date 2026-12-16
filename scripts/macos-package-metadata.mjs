export function resolveMacosPackageMetadata(environment = process.env) {
  const teamIdentifier = environment.VJ_ENGINE_MAC_TEAM_ID?.trim() ?? "";
  if (!/^[A-Z0-9]{10}$/u.test(teamIdentifier)) {
    throw new Error(
      "VJ_ENGINE_MAC_TEAM_ID must be an explicit ten-character Apple Team ID.",
    );
  }

  return Object.freeze({
    appBundleId: "de.vossmedien.vjengine",
    teamIdentifier,
    extendInfo: Object.freeze({
      CFBundleIconFile: "VJEngine.icns",
      CFBundleURLTypes: [
        {
          CFBundleURLName: "de.vossmedien.vjengine",
          CFBundleURLSchemes: ["vjengine"],
        },
      ],
      NSAudioCaptureUsageDescription:
        "VJ Engine analysiert Systemaudio, um Visuals im Takt zu syncen.",
      NSMicrophoneUsageDescription:
        "VJ Engine analysiert Live-Audio, um Visuals im Takt zu syncen.",
    }),
  });
}
