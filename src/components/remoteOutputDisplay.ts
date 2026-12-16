export function resolveSelectedDisplayId(
  displays: DisplayInfo[],
  selectedDisplayId: number | null,
  outputDisplayId: number | null,
): number | null {
  if (!displays.length) {
    return null;
  }

  if (
    outputDisplayId !== null &&
    displays.some((display) => display.id === outputDisplayId)
  ) {
    return outputDisplayId;
  }

  if (
    selectedDisplayId !== null &&
    displays.some((display) => display.id === selectedDisplayId)
  ) {
    return selectedDisplayId;
  }

  return displays.find((display) => display.primary)?.id ?? displays[0].id;
}
