export function unloadMediaElement(element: HTMLMediaElement | null): void {
  if (!element) {
    return;
  }

  element.pause();
  element.removeAttribute("src");

  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }

  element.load();
}

export function unloadMediaElements(
  elements: Array<HTMLMediaElement | null>,
): void {
  for (const element of elements) {
    unloadMediaElement(element);
  }
}

export function replaceMediaElement(
  elements: Array<HTMLMediaElement | null>,
  index: number,
  nextElement: HTMLMediaElement | null,
): void {
  const previousElement = elements[index] ?? null;

  if (previousElement === nextElement) {
    return;
  }

  unloadMediaElement(previousElement);
  elements[index] = nextElement;
}
