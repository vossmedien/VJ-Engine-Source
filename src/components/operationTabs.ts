import { createElement } from "react";
import { CloudUpload, ListPlus, Sparkles } from "lucide-react";
import type { Messages } from "../i18n";
import type { OperationTabItem } from "./OperationControls";

export type OperationsTabId = "autopilot" | "upload" | "ai";

export function buildOperationTabs(
  messages: Messages,
): Array<OperationTabItem<OperationsTabId>> {
  return [
    {
      id: "autopilot",
      label: messages.operations.tabAutopilot,
      icon: createElement(ListPlus, { size: 16 }),
    },
    {
      id: "upload",
      label: messages.operations.tabUpload,
      icon: createElement(CloudUpload, { size: 16 }),
    },
    {
      id: "ai",
      label: messages.operations.tabAi,
      icon: createElement(Sparkles, { size: 16 }),
    },
  ];
}
