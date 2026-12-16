import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DatabaseSync,
  sqliteRuntimeSupport,
  sqliteRuntimePolicy,
} from "./sqliteDatabase";

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("sqliteDatabase", () => {
  it("opens sqlite databases through the central runtime adapter", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-sqlite-adapter-"));
    tempRoots.push(root);
    const database = new DatabaseSync(path.join(root, "library.sqlite3"));

    try {
      database.exec("CREATE TABLE smoke (id TEXT PRIMARY KEY)");
      database.prepare("INSERT INTO smoke (id) VALUES (?)").run("ok");

      expect(
        database.prepare("SELECT id FROM smoke").get() as { id: string },
      ).toEqual({ id: "ok" });
    } finally {
      database.close();
    }
  });

  it("requires the release-candidate Node and supported Electron runtime", () => {
    expect(
      sqliteRuntimeSupport({ electron: "43.1.0", node: "24.18.0" }),
    ).toEqual({ ok: true, reasons: [] });
    expect(
      sqliteRuntimeSupport({ electron: "39.8.10", node: "22.22.1" }),
    ).toEqual({
      ok: false,
      reasons: ["node<24.15.0", "electron<43.0.0"],
    });
    expect(sqliteRuntimeSupport({ node: "24.14.0" })).toEqual({
      ok: false,
      reasons: ["node<24.15.0"],
    });
  });

  it("keeps direct node:sqlite imports out of electron modules", () => {
    const allowed = new Set(["sqliteDatabase.test.ts", "sqliteDatabase.ts"]);
    const offenders = fs
      .readdirSync(__dirname)
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => !allowed.has(file))
      .filter((file) =>
        fs
          .readFileSync(path.join(__dirname, file), "utf8")
          .includes("node:sqlite"),
      );

    expect(offenders).toEqual([]);
    expect(sqliteRuntimePolicy).toMatchObject({
      minimumElectronVersion: "43.0.0",
      minimumNodeVersion: "24.15.0",
      stability: "release-candidate",
      warningPolicy: "none-required",
    });
  });
});
