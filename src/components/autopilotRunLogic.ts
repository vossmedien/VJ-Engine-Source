export function shouldStartAutopilotDiscovery(
  selectedDiscoveryProviders: readonly string[],
): boolean {
  return selectedDiscoveryProviders.length > 0;
}
