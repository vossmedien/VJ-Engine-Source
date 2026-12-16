import type { SchedulerTrackContext } from "./playerTypes";

export function trackContextKey(
  context: SchedulerTrackContext | null | undefined,
): string {
  return context?.trackId ?? context?.id ?? context?.title ?? "";
}
