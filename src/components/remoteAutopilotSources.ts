import type { Messages } from "../i18n";

export function defaultRemoteAutopilotProviderIds(
  discoveryProviderIds: readonly string[],
  providers: readonly ProviderOpsStatus[],
): string[] {
  return discoveryProviderIds.filter((providerId) =>
    providers.some(
      (provider) => provider.id === providerId && provider.configured,
    ),
  );
}

export function buildRemoteAutopilotSourceSummary({
  aiActive,
  discoveryProviders,
  messages,
  selectedProviderIds,
}: {
  aiActive: boolean;
  discoveryProviders: ProviderOpsStatus[];
  messages: Messages;
  selectedProviderIds: string[];
}): string {
  const names = discoveryProviders
    .filter(
      (provider) =>
        provider.configured && selectedProviderIds.includes(provider.id),
    )
    .map((provider) => provider.name);

  if (aiActive) {
    names.push(messages.operations.autopilotAiSource);
  }

  return names.length
    ? names.join(", ")
    : messages.operations.autopilotNoSources;
}
