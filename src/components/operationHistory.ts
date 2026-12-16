export const OPERATION_HISTORY_LIMIT = 24;

export function boundedOperationHistory<T>(
  items: readonly T[],
  isActive: (item: T) => boolean,
  limit = OPERATION_HISTORY_LIMIT,
): T[] {
  const activeCount = items.reduce(
    (count, item) => count + (isActive(item) ? 1 : 0),
    0,
  );
  let inactiveSlots = Math.max(0, Math.floor(limit) - activeCount);

  return items.filter((item) => {
    if (isActive(item)) {
      return true;
    }

    if (inactiveSlots <= 0) {
      return false;
    }

    inactiveSlots -= 1;
    return true;
  });
}
