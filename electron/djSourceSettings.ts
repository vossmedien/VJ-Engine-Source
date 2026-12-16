import fs from "node:fs";
import path from "node:path";
import type { TrackSourceSelectionMode } from "./trackSourceContracts";

type StoredDjSourceSettings = {
  mode: TrackSourceSelectionMode;
  selectedSourceId: string | null;
  updatedAt: string;
};

const DEFAULT_SETTINGS: StoredDjSourceSettings = {
  mode: "auto",
  selectedSourceId: null,
  updatedAt: "",
};

export class DjSourceSettings {
  private readonly filePath: string;

  constructor(runtimeRoot: string) {
    this.filePath = path.join(
      path.resolve(runtimeRoot),
      "dj-source-settings.json",
    );
  }

  read(): StoredDjSourceSettings {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as
        Partial<StoredDjSourceSettings> | undefined;
      const mode = parsed?.mode === "manual" ? "manual" : "auto";
      const selectedSourceId =
        typeof parsed?.selectedSourceId === "string" &&
        parsed.selectedSourceId.trim()
          ? parsed.selectedSourceId.trim()
          : null;
      return {
        mode,
        selectedSourceId,
        updatedAt:
          typeof parsed?.updatedAt === "string" ? parsed.updatedAt : "",
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  update(payload: unknown, knownSourceIds: string[]): StoredDjSourceSettings {
    const record =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {};
    const mode: TrackSourceSelectionMode =
      record.mode === "manual" ? "manual" : "auto";
    const selectedSourceId =
      typeof record.sourceId === "string" &&
      knownSourceIds.includes(record.sourceId)
        ? record.sourceId
        : null;

    if (mode === "manual" && !selectedSourceId) {
      throw new Error("track_source_required");
    }

    const settings: StoredDjSourceSettings = {
      mode,
      selectedSourceId: mode === "manual" ? selectedSourceId : null,
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(settings, null, 2)}\n`, {
      mode: 0o600,
    });
    return settings;
  }
}
