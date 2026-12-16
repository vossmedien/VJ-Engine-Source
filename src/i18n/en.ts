import type { Messages } from "./types";
import { enCore } from "./enCore";
import { enOperations } from "./enOperations";
import { runtimeTextEn } from "./runtimeText/en";

export const en = {
  ...enCore,
  ...enOperations,
  runtimeText: runtimeTextEn,
} satisfies Messages;
