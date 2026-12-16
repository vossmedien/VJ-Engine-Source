import { existsSync } from "node:fs";

export function resolveNativeCommand(command) {
  const homebrewCommand = `/opt/homebrew/bin/${command}`;

  return existsSync(homebrewCommand) ? homebrewCommand : command;
}
