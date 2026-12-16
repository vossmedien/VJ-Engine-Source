import type { Messages } from "../i18n";

type ControlsMessages = Pick<
  Messages["controls"],
  "closeOutput" | "openOutput"
>;

export type ControlOutputAction = {
  className: string;
  icon: "close" | "open";
  label: string;
};

export function controlOutputAction(
  controls: ControlsMessages,
  outputOpen: boolean,
): ControlOutputAction {
  return {
    className: outputOpen ? "rail-button danger" : "rail-button",
    icon: outputOpen ? "close" : "open",
    label: outputOpen ? controls.closeOutput : controls.openOutput,
  };
}
