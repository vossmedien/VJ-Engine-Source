type StoredUploadSession = {
  expiresAt: string;
  files?: UploadFileStatus[];
  id: string;
  uploadPageUrl?: string;
  uploadToken: string;
};

const REMOTE_UPLOAD_SESSION_KEY = "vj-engine.remote-upload-session";

export function readStoredUploadSession(): UploadSessionStatus | null {
  try {
    const raw = localStorage.getItem(REMOTE_UPLOAD_SESSION_KEY);

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<StoredUploadSession>;

    if (!parsed.id || !parsed.uploadToken || !parsed.expiresAt) {
      forgetUploadSession();
      return null;
    }

    if (Date.parse(parsed.expiresAt) <= Date.now()) {
      forgetUploadSession();
      return null;
    }

    return {
      id: parsed.id,
      uploadToken: parsed.uploadToken,
      uploadPageUrl: parsed.uploadPageUrl,
      expiresAt: parsed.expiresAt,
      files: Array.isArray(parsed.files) ? parsed.files : [],
    };
  } catch {
    forgetUploadSession();
    return null;
  }
}

export async function loadStoredUploadSession(): Promise<UploadSessionStatus | null> {
  const stored = readStoredUploadSession();

  if (!stored?.id || !stored.uploadToken) {
    return null;
  }

  const response = await fetch(
    `/api/uploads/${encodeURIComponent(stored.id)}?uploadToken=${encodeURIComponent(
      stored.uploadToken,
    )}`,
  );
  const payload = (await response.json()) as {
    ok?: boolean;
    session?: UploadSessionStatus;
  };

  if (!payload.ok || !payload.session) {
    forgetUploadSession();
    return null;
  }

  storeUploadSession(payload.session);
  return payload.session;
}

export function storeUploadSession(session: UploadSessionStatus): void {
  if (!session.uploadToken) {
    return;
  }

  const stored: StoredUploadSession = {
    id: session.id,
    uploadToken: session.uploadToken,
    uploadPageUrl: session.uploadPageUrl,
    expiresAt: session.expiresAt,
    files: session.files,
  };
  localStorage.setItem(REMOTE_UPLOAD_SESSION_KEY, JSON.stringify(stored));
}

export function forgetUploadSession(): void {
  localStorage.removeItem(REMOTE_UPLOAD_SESSION_KEY);
}
