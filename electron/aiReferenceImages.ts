import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export type AiReferenceImageStatus = {
  id: string;
  name: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
  src: string;
  createdAt: string;
};

export type AiReferenceImageFile = AiReferenceImageStatus & {
  filePath: string;
};

export type AiReferenceImageControllerResult = {
  ok: boolean;
  status: number;
  payload: unknown;
};

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_IMAGES: Record<string, AiReferenceImageStatus["mimeType"]> = {
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export class AiReferenceImages {
  private readonly images = new Map<string, AiReferenceImageFile>();

  constructor(private readonly runtimeRoot: string) {
    this.loadFromDisk();
  }

  list(): AiReferenceImageStatus[] {
    return [...this.images.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map(publicImage);
  }

  get(id: string): AiReferenceImageFile | null {
    return this.images.get(id) ?? null;
  }

  resolve(ids: unknown): AiReferenceImageFile[] {
    if (!Array.isArray(ids)) {
      return [];
    }

    return uniqueStrings(ids)
      .map((id) => this.images.get(id))
      .filter((image): image is AiReferenceImageFile => Boolean(image))
      .slice(0, 3);
  }

  async receive(
    requestUrl: URL,
    request: http.IncomingMessage,
  ): Promise<AiReferenceImageControllerResult> {
    const originalName = requestUrl.searchParams.get("filename") ?? "image.jpg";
    const filename = safeFilename(originalName);
    const extension = path.extname(filename).toLowerCase();
    const mimeType = ALLOWED_IMAGES[extension];

    if (!mimeType) {
      return {
        ok: false,
        status: 400,
        payload: { ok: false, error: "unsupported_image_type" },
      };
    }

    const id = `airef_${crypto.randomUUID().replaceAll("-", "")}`;
    const filePath = referenceImageFilePath(this.runtimeRoot, id, filename);

    try {
      const sizeBytes = await writeRequestToFile(request, filePath);
      const image: AiReferenceImageFile = {
        id,
        name: filename,
        mimeType,
        sizeBytes,
        filePath,
        src: `/api/ai-video/reference-images/${id}/file`,
        createdAt: new Date().toISOString(),
      };

      this.images.set(id, image);
      return {
        ok: true,
        status: 201,
        payload: { ok: true, image: publicImage(image), images: this.list() },
      };
    } catch (error) {
      fs.rmSync(filePath, { force: true });
      return {
        ok: false,
        status: 400,
        payload: {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  private loadFromDisk(): void {
    const directory = referenceImageDirectory(this.runtimeRoot);
    let entries: fs.Dirent[];

    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }

      const image = imageFromDiskFile(directory, entry.name);

      if (image) {
        this.images.set(image.id, image);
      }
    }
  }
}

function publicImage(image: AiReferenceImageFile): AiReferenceImageStatus {
  return {
    id: image.id,
    name: image.name,
    mimeType: image.mimeType,
    sizeBytes: image.sizeBytes,
    src: image.src,
    createdAt: image.createdAt,
  };
}

function uniqueStrings(values: unknown[]): string[] {
  return [
    ...new Set(
      values.map((value) => String(value ?? "").trim()).filter(Boolean),
    ),
  ];
}

function referenceImageDirectory(runtimeRoot: string): string {
  return path.join(runtimeRoot, "inbox", "ai-reference-images");
}

function referenceImageFilePath(
  runtimeRoot: string,
  id: string,
  filename: string,
): string {
  return path.join(referenceImageDirectory(runtimeRoot), `${id}-${filename}`);
}

function imageFromDiskFile(
  directory: string,
  filename: string,
): AiReferenceImageFile | null {
  const extension = path.extname(filename).toLowerCase();
  const mimeType = ALLOWED_IMAGES[extension];
  const base = path.basename(filename, extension);
  const match = base.match(/^(airef_[a-fA-F0-9]{32})(?:-(.+))?$/u);

  if (!mimeType || !match) {
    return null;
  }

  const id = match[1];

  if (!id) {
    return null;
  }

  const filePath = path.join(directory, filename);
  let stats: fs.Stats;

  try {
    stats = fs.statSync(filePath);
  } catch {
    return null;
  }

  const originalName = match[2] ? `${match[2]}${extension}` : filename;

  return {
    id,
    name: originalName,
    mimeType,
    sizeBytes: stats.size,
    filePath,
    src: `/api/ai-video/reference-images/${id}/file`,
    createdAt: stats.birthtime.toISOString(),
  };
}

async function writeRequestToFile(
  request: http.IncomingMessage,
  targetPath: string,
): Promise<number> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const stream = fs.createWriteStream(targetPath, { flags: "wx", mode: 0o600 });
  let size = 0;

  try {
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;

      if (size > MAX_IMAGE_BYTES) {
        throw new Error("Image exceeds the 15 MB limit.");
      }

      if (!stream.write(buffer)) {
        await new Promise<void>((resolve) => stream.once("drain", resolve));
      }
    }
  } finally {
    await endWriteStream(stream);
  }

  return size;
}

function endWriteStream(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once("error", reject);
    stream.end(() => {
      stream.off("error", reject);
      resolve();
    });
  });
}

function safeFilename(filename: string): string {
  const base = path
    .basename(filename)
    .replace(/[^\w. -]/g, "_")
    .trim();
  return base.slice(0, 160) || "image.jpg";
}
