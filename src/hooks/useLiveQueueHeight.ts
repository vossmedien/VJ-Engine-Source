import { useEffect, useState, type CSSProperties, type RefObject } from "react";

const DESKTOP_MEDIA_QUERY = "(min-width: 1101px)";

export function useLiveQueueHeight(
  active: boolean,
  previewRef: RefObject<HTMLElement | null>,
  queueRef: RefObject<HTMLElement | null>,
): CSSProperties | undefined {
  const [queueHeight, setQueueHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!active || typeof ResizeObserver === "undefined") {
      return undefined;
    }

    let animationFrame = 0;
    const measure = () => {
      if (
        !window.matchMedia(DESKTOP_MEDIA_QUERY).matches ||
        !previewRef.current ||
        !queueRef.current
      ) {
        setQueueHeight(null);
        return;
      }

      const previewRect = previewRef.current.getBoundingClientRect();
      const nextHeight = Math.max(0, previewRect.height);

      setQueueHeight((currentHeight) =>
        Math.abs((currentHeight ?? 0) - nextHeight) > 1
          ? Math.round(nextHeight)
          : currentHeight,
      );
    };
    const scheduleMeasure = () => {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(measure);
    };
    const resizeObserver = new ResizeObserver(scheduleMeasure);

    if (previewRef.current) {
      resizeObserver.observe(previewRef.current);
    }

    if (queueRef.current) {
      resizeObserver.observe(queueRef.current);
    }

    window.addEventListener("resize", scheduleMeasure);
    scheduleMeasure();

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", scheduleMeasure);
      resizeObserver.disconnect();
    };
  }, [active, previewRef, queueRef]);

  return active && queueHeight
    ? ({
        "--live-queue-height": `${queueHeight}px`,
      } as CSSProperties)
    : undefined;
}
