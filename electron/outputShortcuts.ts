export type OutputShortcutInput = {
  control?: boolean;
  key: string;
  meta?: boolean;
  shift?: boolean;
  type: string;
};

export function isOutputCloseShortcut(input: OutputShortcutInput): boolean {
  if (input.type !== "keyDown") {
    return false;
  }

  const key = input.key.toLowerCase();

  return key === "w" && Boolean(input.meta || input.control);
}
