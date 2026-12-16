import type { de } from "./de";

export type Locale = "de" | "en";

type WidenMessageValues<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends readonly (infer Value)[]
        ? WidenMessageValues<Value>[]
        : T extends object
          ? { [Key in keyof T]: WidenMessageValues<T[Key]> }
          : T;

export type Messages = WidenMessageValues<typeof de>;
export type RuntimeTextMessages = Messages["runtimeText"];
