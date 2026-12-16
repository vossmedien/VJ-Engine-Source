export type AiReferenceImagesPayload =
  | { ok: true; images: AiReferenceImageStatus[] }
  | { ok?: false; error?: string };

export function remoteApiBaseUrl(status: RemoteStatus): string {
  return `http://127.0.0.1:${status.port}`;
}

export function referenceImagesUrl(token: string, baseUrl = ""): string {
  const params = new URLSearchParams({ token });
  return `${baseUrl}/api/ai-video/reference-images?${params}`;
}

export function referenceImageUploadUrl(
  token: string,
  filename: string,
  baseUrl = "",
): string {
  const params = new URLSearchParams({ filename, token });
  return `${baseUrl}/api/ai-video/reference-images?${params}`;
}

export function referenceImageSrc(
  image: AiReferenceImageStatus,
  token: string,
  baseUrl = "",
): string {
  const params = new URLSearchParams({ token });
  return `${baseUrl}${image.src}?${params}`;
}
