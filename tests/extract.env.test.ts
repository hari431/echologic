import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLocalEnv, parseEnvFile } from "../src/extract/env.js";

const ENV_NAME = "ECHOLOGIC_ENV_LOADER_TEST";

describe("local env loading", () => {
  afterEach(() => {
    delete process.env[ENV_NAME];
  });

  it("parses dotenv lines with quotes, export and comments", () => {
    const parsed = parseEnvFile(
      [
        "# comment",
        `${ENV_NAME}=unquoted`,
        `OTHER="quoted value"`,
        `single='single value'`,
        `export EXPORTED=exported-value`,
        `EMPTY=`,
        "not a line",
      ].join("\n"),
    );
    expect(parsed[ENV_NAME]).toBe("unquoted");
    expect(parsed["OTHER"]).toBe("quoted value");
    expect(parsed["single"]).toBe("single value");
    expect(parsed["EXPORTED"]).toBe("exported-value");
    expect(parsed["EMPTY"]).toBe("");
  });

  it("loads .env.local without overriding existing process environment", () => {
    const dir = mkdtempSync(join(tmpdir(), "echologic-env-"));
    try {
      writeFileSync(join(dir, ".env.local"), `${ENV_NAME}=from-file\n`, "utf8");
      process.env[ENV_NAME] = "from-process";
      expect(loadLocalEnv({ root: dir })).toEqual([".env.local"]);
      expect(process.env[ENV_NAME]).toBe("from-process");

      delete process.env[ENV_NAME];
      loadLocalEnv({ root: dir });
      expect(process.env[ENV_NAME]).toBe("from-file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips empty values and missing files", () => {
    const dir = mkdtempSync(join(tmpdir(), "echologic-env-"));
    try {
      writeFileSync(join(dir, ".env.local"), `${ENV_NAME}=\n`, "utf8");
      delete process.env[ENV_NAME];
      expect(loadLocalEnv({ root: dir })).toEqual([".env.local"]);
      expect(process.env[ENV_NAME]).toBeUndefined();
      expect(loadLocalEnv({ root: join(dir, "missing") })).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
