import { useEffect } from "react";

export function useReactCommitProbe(surface: string): void {
  useEffect(() => {
    const register = () => {
      const probe = window.__vjPerformanceProbe?.reactCommits;
      if (!probe) return;
      probe.bySurface[surface] ??= 0;
      if (!probe.registeredSurfaces.includes(surface)) {
        probe.registeredSurfaces.push(surface);
        probe.registeredSurfaces.sort();
      }
    };
    register();
    window.addEventListener("vj-performance-probe-start", register);
    return () =>
      window.removeEventListener("vj-performance-probe-start", register);
  }, [surface]);

  useEffect(() => {
    const probe = window.__vjPerformanceProbe?.reactCommits;
    if (!probe) return;
    probe.total += 1;
    probe.bySurface[surface] = (probe.bySurface[surface] ?? 0) + 1;
  });
}
