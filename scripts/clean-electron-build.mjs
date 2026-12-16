import fs from "node:fs";
import path from "node:path";

const output = path.resolve("dist-electron");
fs.rmSync(output, { force: true, recursive: true });
fs.mkdirSync(output, { recursive: true });
