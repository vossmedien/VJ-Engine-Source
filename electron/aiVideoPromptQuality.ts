import type { AiVideoTrackContext } from "./aiVideoJobs";

export function aiPromptQualityDirections({
  index,
  note,
  presetLabel,
  trackContext,
}: {
  index: number;
  note?: string;
  presetLabel: string;
  trackContext: AiVideoTrackContext;
}): string[] {
  const haystack = promptHaystack(presetLabel, trackContext, note);
  const calm = isCalmTheme(haystack);

  return [
    calm ? calmRhythmDirection(trackContext) : rhythmDirection(trackContext),
    trackVisualDirection(presetLabel, trackContext, note, index, haystack),
    cameraPlanDirection(trackContext, index, haystack),
    loopDirection(index, calm),
  ];
}

function rhythmDirection(trackContext: AiVideoTrackContext): string {
  const bpm =
    typeof trackContext.bpm === "number" && Number.isFinite(trackContext.bpm)
      ? ` around ${Math.round(trackContext.bpm)} BPM`
      : "";

  return [
    "Make the motion visibly rhythm-aware:",
    [
      "steps, shoulders, hands, camera pushes, and light pulses",
      `land on a steady 4/4 beat${bpm}.`,
    ].join(" "),
    "Do not rely on camera shake only; dancers should physically accent the beat.",
    "Avoid frozen frames, repeated stills, stop-motion jitter, and abrupt freezes.",
  ].join(" ");
}

function calmRhythmDirection(trackContext: AiVideoTrackContext): string {
  const bpm =
    typeof trackContext.bpm === "number" && Number.isFinite(trackContext.bpm)
      ? ` around ${Math.round(trackContext.bpm)} BPM`
      : "";

  return [
    "Make the motion visibly musical but calm:",
    [
      "breath, flowing posture changes, camera drift, water, fabric,",
      `and soft light shifts follow phrases and downbeats${bpm}.`,
    ].join(" "),
    "Avoid jitter, abrupt speed ramps, fake camera shake, and frozen frames.",
  ].join(" ");
}

function trackVisualDirection(
  presetLabel: string,
  trackContext: AiVideoTrackContext,
  note: string | undefined,
  index: number,
  haystack = promptHaystack(presetLabel, trackContext, note),
): string {
  const directions = ["Visual direction:"];

  if (
    /\b(yoga|meditation|breath|calm|relax|slow|zen|mindful)\b/u.test(haystack)
  ) {
    directions.push(
      "slow yoga or meditation flow, warm skin tones, soft textile movement.",
    );
  } else if (
    /\b(ambient|downtempo|chill|spa|soundscape|sleep)\b/u.test(haystack)
  ) {
    directions.push(
      "atmospheric slow motion, natural textures, light gradients, no club cues.",
    );
  } else if (
    /\b(nature|forest|ocean|water|mountain|sunrise|plants)\b/u.test(haystack)
  ) {
    directions.push(
      "natural landscape motion with water, wind, clouds, leaves, and soft light.",
    );
  } else if (/\b(rap|hip hop|hip-hop|trap|street|urban)\b/u.test(haystack)) {
    directions.push(
      "urban hip hop energy, real locations, head nods, hand movement, style.",
    );
  } else if (
    /\b(dinner|lounge|bar|restaurant|cocktail|warm)\b/u.test(haystack)
  ) {
    directions.push(
      "warm social lounge mood, subtle human motion, table and light details.",
    );
  } else if (
    /\b(industrial|warehouse|underground|factory|basement)\b/u.test(haystack)
  ) {
    directions.push(
      "raw warehouse or concrete club, close humid dancefloor energy.",
    );
  } else if (/\b(urban|city|street|metro|neon)\b/u.test(haystack)) {
    directions.push(
      "urban night-club energy with moving people and real locations.",
    );
  } else if (
    /\b(euphoric|euphoria|release|uplifting|hands up)\b/u.test(haystack)
  ) {
    directions.push("rising euphoric crowd motion, hands up, shared release.");
  } else if (/\b(retro|vintage|commercial|80s|90s)\b/u.test(haystack)) {
    directions.push(
      "retro camera texture, real people, analog dancefloor mood.",
    );
  } else {
    directions.push(visualVariation(trackContext, index));
  }

  if (
    /\b(ball|balloon|plush|plüschtier|unicorn|einhorn|mascot)\b/u.test(haystack)
  ) {
    directions.push(
      "Show the object motif as a fleeting prop passed through the crowd.",
    );
  }

  return directions.join(" ");
}

function cameraPlanDirection(
  trackContext: AiVideoTrackContext,
  index: number,
  haystack = promptHaystack("", trackContext),
): string {
  const plans = isCalmTheme(haystack)
    ? [
        "Shot plan: slow push across hands and breath, then a wide flowing pose.",
        "Shot plan: drifting close texture, then calm body movement on a phrase.",
        "Shot plan: soft nature detail, then a smooth return to the first frame.",
        "Shot plan: low quiet movement, then light changes on the downbeat.",
      ]
    : [
        "Shot plan: shoulder-height push through the crowd, then close hands.",
        "Shot plan: low angle feet and hips, then faces reacting to the drop.",
        "Shot plan: wide packed dancefloor wave, then tight sweaty motion.",
        "Shot plan: side-lit silhouettes crossing, then a camera turn on the beat.",
        "Shot plan: over-shoulder dancer view, then lights hit on downbeats.",
        "Shot plan: handheld path through bodies, then a soft loop return.",
      ];
  const seed = `${trackContext.trackId ?? ""}${trackContext.title ?? ""}${index}`;

  return plans[hashText(seed) % plans.length] ?? plans[0];
}

function loopDirection(index: number, calm: boolean): string {
  const endings = calm
    ? [
        "End with matching calm motion and framing for a quick soft crossfade.",
        "Keep the last second flowing so replay feels like one continuous breath.",
        "Avoid fade to black; keep light and body motion alive through the ending.",
      ]
    : [
        "End with similar energy and framing to the first second for a quick crossfade.",
        "Keep the final beat moving forward so replay does not feel like a restart.",
        "Avoid a fade to black; keep people and camera motion continuous at the end.",
      ];

  return endings[index % endings.length] ?? endings[0];
}

function visualVariation(
  trackContext: AiVideoTrackContext,
  index: number,
): string {
  const haystack = promptHaystack("", trackContext);
  const variations = isCalmTheme(haystack)
    ? [
        "slow breath-led movement with soft natural light.",
        "smooth close textures, fabric, hands, plants, and gentle body motion.",
        "wide calm room or landscape movement with no hard cuts.",
        "water, light, and human movement phrased slowly with the music.",
      ]
    : [
        "camera pushes through dancers from shoulder height.",
        "low-angle shots of feet, hands, and bodies moving together.",
        "wide crowd waves mixed with close faces and sweat-lit motion.",
        "side-lit silhouettes crossing a packed dancefloor.",
        "over-shoulder movement inside a dense crowd with natural body accents.",
        "fast but smooth cuts between dancers, lights, and crowd reactions.",
      ];
  const seed = `${trackContext.trackId ?? ""}${trackContext.title ?? ""}${index}`;

  return variations[hashText(seed) % variations.length] ?? variations[0];
}

function promptHaystack(
  presetLabel: string,
  trackContext: AiVideoTrackContext,
  note?: string,
): string {
  return [
    presetLabel,
    trackContext.title,
    trackContext.artist,
    trackContext.genre,
    trackContext.contextSummary,
    trackContext.lyricsSummary,
    note,
  ]
    .join(" ")
    .toLowerCase();
}

function isCalmTheme(haystack: string): boolean {
  return /\b(yoga|ambient|meditation|breath|calm|relax|slow|zen|spa|nature|forest|ocean|water|downtempo|chill)\b/u.test(
    haystack,
  );
}

function hashText(value: string): number {
  return [...value].reduce((hash, char) => hash + char.charCodeAt(0), 0);
}
