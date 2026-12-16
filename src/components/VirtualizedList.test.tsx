import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { VirtualizedList } from "./VirtualizedList";

type Fixture = { id: string };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return (this as HTMLElement).classList.contains("virtualized-list")
        ? 480
        : 48;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => 800,
  });
});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const height = this.hasAttribute("data-index") ? 48 : 480;
      return {
        bottom: height,
        height,
        left: 0,
        right: 800,
        toJSON: () => ({}),
        top: 0,
        width: 800,
        x: 0,
        y: 0,
      };
    },
  );
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  container?.remove();
  container = null;
  root = null;
});

describe("VirtualizedList", () => {
  it.each([
    { library: 0, queue: 24 },
    { library: 200, queue: 96 },
    { library: 500, queue: 240 },
    { library: 500, queue: 500 },
  ])(
    "bounds mounted rows for the $queue/$library queue-library scenario",
    async ({ library, queue }) => {
      const queueList = await mountList(queue, "queue");
      expectRowBudget(queueList, queue);

      await unmountList();

      const libraryList = await mountList(library, "library");
      expectRowBudget(libraryList, library);
    },
  );

  it("pins the focused row while a long list scrolls away", async () => {
    const list = await mountList(500, "focus");
    const focusedButton = list.querySelector<HTMLButtonElement>(
      '[data-index="5"] button',
    );

    expect(focusedButton).not.toBeNull();
    await act(async () => {
      focusedButton?.focus();
      await Promise.resolve();
    });

    await act(async () => {
      list.scrollTop = 20_000;
      list.dispatchEvent(new Event("scroll"));
      await Promise.resolve();
    });

    const indices = mountedIndices(list);
    expect(indices).toContain(5);
    expect(indices.some((index) => index > 400)).toBe(true);
  });

  it("does not rerender rows when stable large-list inputs are unchanged", async () => {
    const items = fixtures(500, "stable");
    const renderItem = vi.fn((item: Fixture) => (
      <button type="button">{item.id}</button>
    ));
    const getItemKey = (item: Fixture) => item.id;
    const list = await mount(
      <VirtualizedList
        className="stable-list"
        estimateSize={48}
        getItemKey={getItemKey}
        items={items}
        maxHeight="480px"
        renderItem={renderItem}
      />,
    );
    const initialRenderCount = renderItem.mock.calls.length;

    expect(initialRenderCount).toBeGreaterThan(0);
    expect(initialRenderCount).toBeLessThan(40);

    await act(async () => {
      root?.render(
        <VirtualizedList
          className="stable-list"
          estimateSize={48}
          getItemKey={getItemKey}
          items={items}
          maxHeight="480px"
          renderItem={renderItem}
        />,
      );
      await Promise.resolve();
    });

    expect(renderItem).toHaveBeenCalledTimes(initialRenderCount);
    expect(list.dataset.virtualized).toBe("true");
  });
});

async function mountList(
  count: number,
  prefix: string,
): Promise<HTMLDivElement> {
  const list = await mount(
    <VirtualizedList
      className={`${prefix}-list`}
      estimateSize={48}
      getItemKey={(item) => item.id}
      items={fixtures(count, prefix)}
      maxHeight="480px"
      renderItem={(item) => <button type="button">{item.id}</button>}
    />,
  );
  return list;
}

async function mount(element: ReactNode): Promise<HTMLDivElement> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(element);
    await Promise.resolve();
  });

  const list = container.querySelector<HTMLDivElement>("[data-virtualized]");
  expect(list).not.toBeNull();
  return list as HTMLDivElement;
}

async function unmountList(): Promise<void> {
  if (root) {
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
  }
  container?.remove();
  container = null;
  root = null;
}

function expectRowBudget(list: HTMLDivElement, total: number): void {
  if (total <= 80) {
    expect(list.dataset.virtualized).toBe("false");
    expect(list.querySelectorAll(".virtualized-list-flat-item")).toHaveLength(
      total,
    );
    return;
  }

  const mounted = list.querySelectorAll(".virtualized-list-item").length;
  expect(list.dataset.virtualized).toBe("true");
  expect(mounted).toBeGreaterThan(0);
  expect(mounted).toBeLessThan(40);
  expect(mounted).toBeLessThan(total);
}

function mountedIndices(list: HTMLDivElement): number[] {
  return [...list.querySelectorAll<HTMLElement>("[data-index]")].map((item) =>
    Number(item.dataset.index),
  );
}

function fixtures(count: number, prefix: string): Fixture[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
  }));
}
