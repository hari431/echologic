import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/run.js";
import { fixturePath } from "./helpers.js";

type Captured = { out: string[]; err: string[] };

function capture(argv: string[]): { code: number; output: Captured } {
  const out: string[] = [];
  const err: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    out.push(args.map(String).join(" "));
  });
  const errorSpy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    err.push(args.map(String).join(" "));
  });
  try {
    const code = main(argv);
    return { code, output: { out, err } };
  } finally {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CLI", () => {
  it("prints usage with no arguments", () => {
    const { code, output } = capture([]);
    expect(code).toBe(0);
    expect(output.out.join("\n")).toContain("EchoLogic EL-01");
  });

  it("demonstrates identical digests across two executions of the booking fixture", () => {
    const first = capture(["demo"]);
    const second = capture(["demo"]);
    expect(first.code).toBe(0);
    expect(second.code).toBe(0);
    const digestOf = (lines: string[]): string | undefined => lines.find((line) => line.startsWith("run 1 trace digest:"))?.split(":")[1]?.trim();
    const digest2Of = (lines: string[]): string | undefined => lines.find((line) => line.startsWith("run 2 trace digest:"))?.split(":")[1]?.trim();
    expect(digestOf(first.output.out)).toBeDefined();
    expect(digestOf(first.output.out)).toBe(digest2Of(first.output.out));
    expect(first.output.out.join("\n")).toContain("identical:             true");
    expect(digestOf(first.output.out)).toBe(digestOf(second.output.out));
  });

  it("simulates the checkout fixture and reports ok", () => {
    const { code, output } = capture([
      "simulate",
      "--model",
      fixturePath("synthetic/checkout/model.json"),
      "--script",
      fixturePath("synthetic/checkout/script.json"),
    ]);
    expect(code).toBe(0);
    const text = output.out.join("\n");
    expect(text).toContain("outcome: ok");
    expect(text).toContain("act-place -> ok [tr-place-order]");
    expect(text).toMatch(/trace digest: [0-9a-f]{64}/);
  });

  it("honours --max-steps", () => {
    const { code, output } = capture([
      "simulate",
      "--model",
      fixturePath("synthetic/booking/model.json"),
      "--script",
      fixturePath("synthetic/booking/script.json"),
      "--max-steps",
      "2",
    ]);
    expect(code).toBe(0);
    expect(output.out.join("\n")).toContain("outcome: step-limit");
  });

  it("compiles a model and prints its digest", () => {
    const { code, output } = capture(["compile", "--model", fixturePath("synthetic/booking/model.json")]);
    expect(code).toBe(0);
    expect(output.out.join("\n")).toMatch(/compiled digest: [0-9a-f]{64}/);
  });

  it("reports a missing file and an unknown command as errors", () => {
    const missing = capture(["compile", "--model", fixturePath("synthetic/none/model.json")]);
    expect(missing.code).toBe(2);
    expect(missing.output.err.join("\n")).toContain("cannot read");

    const unknown = capture(["frobnicate"]);
    expect(unknown.code).toBe(2);
    expect(unknown.output.err.join("\n")).toContain("unknown command");
  });
});
