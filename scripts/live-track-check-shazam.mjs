export const shazamKitRecognitionTimeoutMs = 35_000;

export function recognizeShazamKit(target, postJson) {
  return postJson(
    target,
    "/api/track-sources/shazamkit/recognize-once",
    {},
    shazamKitRecognitionTimeoutMs,
  );
}
