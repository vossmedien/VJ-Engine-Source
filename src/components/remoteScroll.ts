type RemoteScrollTarget = {
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  scrollTo: (options: ScrollToOptions) => void;
};

export function resetRemoteScrollPosition(
  target: RemoteScrollTarget = window,
): void {
  const scroll = () => {
    target.scrollTo({ behavior: "auto", left: 0, top: 0 });
  };

  if (typeof target.requestAnimationFrame === "function") {
    target.requestAnimationFrame(scroll);
    return;
  }

  scroll();
}
