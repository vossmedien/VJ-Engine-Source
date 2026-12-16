const suppressionClass = "clip-previews-suppressed";
const restoreHandlers = new WeakMap<Document, EventListener>();

export function dismissPlaylistPreviews(root: Document = document): void {
  const activeElement = root.activeElement;
  const view = root.defaultView;
  const previousRestore = restoreHandlers.get(root);

  if (
    view &&
    activeElement instanceof view.HTMLElement &&
    activeElement.closest(".clip-preview")
  ) {
    activeElement.blur();
  }

  if (previousRestore) root.removeEventListener("pointermove", previousRestore);
  root.documentElement.classList.add(suppressionClass);

  const restore: EventListener = () => {
    if (root.querySelector(".clip-preview:hover")) return;
    root.documentElement.classList.remove(suppressionClass);
    root.removeEventListener("pointermove", restore);
    restoreHandlers.delete(root);
  };
  restoreHandlers.set(root, restore);
  root.addEventListener("pointermove", restore, { passive: true });
}
