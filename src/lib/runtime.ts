export type RuntimePaths = {
  root: string;
  cache: string;
  logs: string;
  temp: string;
};

export type RuntimeVersions = {
  chrome: string;
  electron: string;
  node: string;
};

export type RuntimeStatusMode = "electron" | "browser" | "unavailable";

export type RuntimeStatus =
  | {
      mode: "electron";
      paths: RuntimePaths;
      versions: RuntimeVersions;
    }
  | {
      mode: "browser";
      paths: RuntimePaths;
      versions: RuntimeVersions;
    }
  | {
      mode: "unavailable";
      error?: string;
    };

export function hasRuntimePathShape(value: unknown): value is RuntimePaths {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<Record<keyof RuntimePaths, unknown>>;
  return ["root", "cache", "logs", "temp"].every(
    (key) => typeof candidate[key as keyof RuntimePaths] === "string",
  );
}

export function getRendererRuntimeStatus(): RuntimeStatus {
  if (!window.vjEngine) {
    return {
      mode: "browser",
      paths: {
        root: "browser-preview",
        cache: "browser-preview",
        logs: "browser-preview",
        temp: "browser-preview",
      },
      versions: {
        chrome: "browser",
        electron: "not available",
        node: "not available",
      },
    };
  }

  return {
    mode: "browser",
    paths: {
      root: "pending",
      cache: "pending",
      logs: "pending",
      temp: "pending",
    },
    versions: window.vjEngine.versions,
  };
}
