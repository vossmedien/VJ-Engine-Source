export type NetworkSmokeRun = {
  createdAt: string;
  id: string;
  operationParentId?: string | null;
  status: string;
};

export function rememberRelatedProviderRuns<T extends NetworkSmokeRun>(
  history: Map<string, T>,
  runs: T[],
  initialRunId: string,
): T[];
