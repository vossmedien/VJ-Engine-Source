export function shouldOwnBeatClockRoute(
  route: string,
  hasElectronBridge: boolean,
): boolean {
  if (route === "/output" || route === "/upload") {
    return false;
  }

  if (route === "/remote") {
    return hasElectronBridge;
  }

  return true;
}
