import { shazamKitProviderStatus } from "./shazamKitProvider";

export type ProviderOpsStatus = {
  id: string;
  name: string;
  kind: "local" | "network" | "stock" | "upload" | "ai-video" | "track";
  enabledByDefault: boolean;
  configured: boolean;
  requiresKey: boolean;
  keyEnv?: string;
  keyAliases?: string[];
};

export function providerOpsStatus(): ProviderOpsStatus[] {
  const shazamKit = shazamKitProviderStatus();

  return [
    {
      id: "local-folder",
      name: "Local Folder",
      kind: "local",
      enabledByDefault: true,
      configured: true,
      requiresKey: false,
    },
    {
      id: "youtube",
      name: "YouTube",
      kind: "network",
      enabledByDefault: false,
      configured: true,
      requiresKey: false,
    },
    {
      id: "pexels",
      name: "Pexels",
      kind: "stock",
      enabledByDefault: false,
      configured: hasEnv("PEXELS_API_KEY"),
      requiresKey: true,
      keyEnv: "PEXELS_API_KEY",
    },
    {
      id: "pixabay",
      name: "Pixabay",
      kind: "stock",
      enabledByDefault: false,
      configured: hasEnv("PIXABAY_API_KEY", "PEXABAY_API_KEY"),
      requiresKey: true,
      keyEnv: "PIXABAY_API_KEY",
      keyAliases: ["PEXABAY_API_KEY"],
    },
    {
      id: "uploads",
      name: "Uploads",
      kind: "upload",
      enabledByDefault: true,
      configured: true,
      requiresKey: false,
    },
    {
      id: "ai-google",
      name: "Google AI Video",
      kind: "ai-video",
      enabledByDefault: false,
      configured: hasEnv("GEMINI_API_KEY"),
      requiresKey: true,
      keyEnv: "GEMINI_API_KEY",
    },
    {
      id: "playlist-curator",
      name: "Playlist Curator",
      kind: "track",
      enabledByDefault: true,
      configured: true,
      requiresKey: false,
    },
    {
      id: "shazamkit",
      name: "ShazamKit",
      kind: "track",
      enabledByDefault: false,
      configured: shazamKit.configured,
      requiresKey: false,
    },
  ];
}

function hasEnv(...keys: string[]): boolean {
  return keys.some((key) => Boolean(process.env[key]));
}
