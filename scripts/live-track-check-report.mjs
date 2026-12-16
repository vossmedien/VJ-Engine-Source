import fs from "node:fs/promises";
import path from "node:path";

export async function writeLiveTrackCheckReport(filePath, report) {
  if (!filePath) {
    return;
  }

  const absolutePath = path.resolve(filePath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.chmod(absolutePath, 0o600);
}
