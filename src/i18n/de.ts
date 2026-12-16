import { deCore } from "./deCore";
import { deOperations } from "./deOperations";
import { runtimeTextDe } from "./runtimeText/de";

export const de = {
  ...deCore,
  ...deOperations,
  runtimeText: runtimeTextDe,
};
