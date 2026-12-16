import path from "node:path";
import { resolveLibraryMediaPath } from "./library";
import {
  NativeOutputRuntime,
  nativeOutputEnabledByDefault,
} from "./nativeOutputRuntime";

export function createMainNativeOutput(getRuntimeRoot: () => string) {
  const helperName = "vj-native-output-helper";
  return new NativeOutputRuntime({
    enabled: nativeOutputEnabledByDefault({
      systemVersion: process.getSystemVersion(),
    }),
    helperPaths: [
      process.env.VJ_ENGINE_NATIVE_OUTPUT_HELPER || "",
      path.join(process.resourcesPath, helperName),
      path.resolve(__dirname, "../build/native", helperName),
      path.resolve(process.cwd(), "build/native", helperName),
    ].filter(Boolean),
    resolveMediaPath: (assetId) =>
      resolveLibraryMediaPath(getRuntimeRoot(), assetId, "proxy"),
    statusPath: () =>
      path.join(getRuntimeRoot(), "logs", "native-output-status.json"),
  });
}
