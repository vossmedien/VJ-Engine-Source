import type { MediaClip } from "../lib/player";

export const demoClips: MediaClip[] = [
  {
    id: "neon-grid-a",
    title: "Neon Grid A",
    src: "samples/neon-grid-a.mp4",
    durationSeconds: 6,
    source: "local-demo",
  },
  {
    id: "color-bars-b",
    title: "Color Bars B",
    src: "samples/color-bars-b.mp4",
    durationSeconds: 6,
    source: "local-demo",
  },
  {
    id: "fractal-c",
    title: "Fractal C",
    src: "samples/fractal-c.mp4",
    durationSeconds: 6,
    source: "local-demo",
  },
  {
    id: "invalid-diagnostic",
    title: "Invalid File Diagnostic",
    src: "samples/invalid-diagnostic.mp4",
    durationSeconds: 0,
    source: "diagnostic",
  },
];
