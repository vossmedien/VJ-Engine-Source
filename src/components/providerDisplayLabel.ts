import type { Messages } from "../i18n";

const providerKeyById: Record<string, keyof Messages["providers"]> = {
  "ai-google": "aiGoogle",
  local: "local",
  "local-folder": "local",
  pexels: "pexels",
  pixabay: "pixabay",
  upload: "upload",
  uploads: "upload",
  youtube: "youtube",
};

export function providerDisplayLabel(
  providerId: string | undefined,
  messages: Messages,
): string {
  if (!providerId) {
    return "";
  }

  const providerKey = providerKeyById[providerId];

  return providerKey ? messages.providers[providerKey] : providerId;
}
