import { useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n";
import {
  nextFeedbackItems,
  type OperationFeedback,
} from "./operationFeedbackLogic";

const FEEDBACK_TIMEOUT_MS = 5200;

export function useOperationFeedback(messages: Messages) {
  const [feedbackItems, setFeedbackItems] = useState<OperationFeedback[]>([]);
  const addFeedback = useCallback(
    (feedback: Omit<OperationFeedback, "id">) => {
      setFeedbackItems((current) =>
        nextFeedbackItems(messages, current, feedback),
      );
    },
    [messages],
  );
  const dismissFeedback = useCallback((id: string) => {
    setFeedbackItems((current) => current.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    if (!feedbackItems.length) {
      return;
    }

    const timer = window.setTimeout(() => {
      setFeedbackItems((current) => current.slice(0, -1));
    }, FEEDBACK_TIMEOUT_MS);

    return () => window.clearTimeout(timer);
  }, [feedbackItems]);

  return { addFeedback, dismissFeedback, feedbackItems };
}
