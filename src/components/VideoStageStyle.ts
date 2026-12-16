import type { CSSProperties } from "react";
import type { PlayerState } from "../lib/player";

export function createVideoStageStyle(
  state: PlayerState,
  outputMode: boolean,
  loopBlendMs: number,
): CSSProperties {
  const uniforms = state.visual.frame.uniforms;
  const beatAmount = Math.min(
    1,
    uniforms.pulse * 1.85 +
      uniforms.bloom * 0.55 +
      uniforms.energy * 0.35 +
      uniforms.low * 0.28,
  );
  const baseStyle = {
    "--vj-crossfade-ms": `${state.visual.crossfadeMs}ms`,
    "--vj-loop-blend-ms": `${loopBlendMs}ms`,
  } as CSSProperties;
  if (outputMode) return baseStyle;

  const beatOpacity = Math.min(
    0.56,
    (uniforms.flash * 1.55 + uniforms.bloom * 0.66 + beatAmount * 0.42) * 1.25,
  );
  const overlayOpacity = Math.min(
    0.52,
    (uniforms.flash + uniforms.bloom * 0.5 + beatAmount * 0.24) * 1.25,
  );
  const scaleDrive = beatAmount * 0.052 + uniforms.low * 0.02;

  return {
    ...baseStyle,
    "--vj-low": uniforms.low,
    "--vj-mid": uniforms.mid,
    "--vj-high": uniforms.high,
    "--vj-energy": uniforms.energy,
    "--vj-pulse": uniforms.pulse,
    "--vj-flash": uniforms.flash,
    "--vj-bloom": uniforms.bloom,
    "--vj-beat": beatAmount,
    "--vj-beat-opacity": beatOpacity,
    "--vj-beat-scale": 1 + beatAmount * 0.1,
    "--vj-video-scale": 1 + Math.min(0.07, scaleDrive),
    "--vj-brightness": 1 + beatAmount * 0.08 + uniforms.low * 0.04,
    "--vj-low-glow": uniforms.low * 0.24,
    "--vj-mid-glow": uniforms.mid * 0.18,
    "--vj-high-glow": uniforms.high * 0.2,
    "--vj-scanline": uniforms.pulse * 0.06,
    "--vj-overlay-opacity": overlayOpacity,
    "--vj-fallback-opacity": Math.min(0.18, uniforms.energy * 0.24),
    "--vj-contrast": uniforms.contrast,
    "--vj-saturation": uniforms.saturation,
    "--vj-hue": `${uniforms.hueRotateDeg}deg`,
  } as CSSProperties;
}
