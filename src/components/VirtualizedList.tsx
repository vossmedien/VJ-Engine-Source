import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  memo,
  useCallback,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";

export const DEFAULT_VIRTUALIZATION_THRESHOLD = 80;

function VirtualizedListComponent<T>({
  className,
  estimateSize,
  getItemKey,
  items,
  maxHeight,
  renderItem,
  threshold = DEFAULT_VIRTUALIZATION_THRESHOLD,
}: {
  className: string;
  estimateSize: number;
  getItemKey: (item: T, index: number) => string;
  items: T[];
  maxHeight?: string;
  renderItem: (item: T, index: number) => ReactNode;
  threshold?: number;
}) {
  const parentRef = useRef<HTMLDivElement | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const virtualized = items.length > threshold;
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const visible = defaultRangeExtractor(range);
      if (focusedIndex === null || visible.includes(focusedIndex)) {
        return visible;
      }
      return [...visible, focusedIndex].sort((a, b) => a - b);
    },
    [focusedIndex],
  );
  // TanStack Virtual intentionally exposes imperative functions; React Compiler
  // must leave this component's memoization to the library.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    enabled: virtualized,
    estimateSize: () => estimateSize,
    getItemKey: (index) => getItemKey(items[index], index),
    getScrollElement: () => parentRef.current,
    overscan: 8,
    rangeExtractor,
  });

  if (!virtualized) {
    return (
      <div className={className} data-virtualized="false">
        {items.map((item, index) => (
          <div
            className="virtualized-list-flat-item"
            key={getItemKey(item, index)}
          >
            {renderItem(item, index)}
          </div>
        ))}
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      className={`${className} virtualized-list`}
      data-virtualized="true"
      ref={parentRef}
      style={{
        display: "block",
        maxHeight,
        overflow: "auto",
        position: "relative",
      }}
      onBlurCapture={(event) => handleBlur(event, setFocusedIndex)}
      onFocusCapture={(event) => setFocusedIndex(virtualIndex(event.target))}
    >
      <div
        className="virtualized-list-inner"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualItems.map((virtualItem) => (
          <div
            className="virtualized-list-item"
            data-index={virtualItem.index}
            key={virtualItem.key}
            ref={virtualizer.measureElement}
            style={{ transform: `translateY(${virtualItem.start}px)` }}
          >
            {renderItem(items[virtualItem.index], virtualItem.index)}
          </div>
        ))}
      </div>
    </div>
  );
}

export const VirtualizedList = memo(
  VirtualizedListComponent,
) as typeof VirtualizedListComponent;

function handleBlur(
  event: FocusEvent<HTMLDivElement>,
  setFocusedIndex: (index: number | null) => void,
) {
  if (!event.currentTarget.contains(event.relatedTarget)) setFocusedIndex(null);
}

function virtualIndex(target: EventTarget | null): number | null {
  if (!(target instanceof Element)) return null;
  const item = target.closest<HTMLElement>("[data-index]");
  const index = Number(item?.dataset.index);
  return Number.isSafeInteger(index) ? index : null;
}
