export function outputWindowCloseAction({
  appQuitting,
  closeRequested,
  recoveryInFlight,
}: {
  appQuitting: boolean;
  closeRequested: boolean;
  recoveryInFlight: boolean;
}): "close" | "recover" | "wait" {
  if (recoveryInFlight) {
    return "wait";
  }

  return appQuitting || closeRequested ? "close" : "recover";
}
