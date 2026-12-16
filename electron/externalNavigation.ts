export const GOOGLE_AI_BILLING_URL = "https://ai.studio/billing";

export function handleMainWindowOpen(
  url: string,
  openExternal: (url: string) => Promise<unknown>,
): { action: "deny" } {
  if (url === GOOGLE_AI_BILLING_URL) {
    void openExternal(url).catch(() => undefined);
  }

  return { action: "deny" };
}
