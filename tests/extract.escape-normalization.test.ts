import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptGeminiModelResponse, normalizeExpressionStringEscapes } from "../src/extract/adapter.js";
import { wrapAndValidate } from "../src/extract/pipeline.js";
import { REPO_ROOT } from "./helpers.js";

describe("expression string escape normalization", () => {
  it("preserves an unknown regex escape by doubling the backslash", () => {
    const input = String.raw`matches(email, "^[^@]+@[^@]+\.[A-Za-z]{2,}$")`;
    const result = normalizeExpressionStringEscapes(input);
    expect(result.changed).toBe(1);
    expect(result.value).toBe(input.replace("\\.", "\\\\."));
  });

  it("leaves known DSL escapes and plain strings untouched", () => {
    const expressions = ['name == "a\\nb"', 'path == "C:\\\\tmp"', "x == 'it\\'s'", 'matches(text, "[0-9]+")'];
    for (const expression of expressions) {
      const result = normalizeExpressionStringEscapes(expression);
      expect(result.changed).toBe(0);
      expect(result.value).toBe(expression);
    }
  });

  it("records provenance and recovers the preserved shopping response", () => {
    const raw = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/extract/shopping.raw-request-12.json"), "utf8"));
    const adapted = adaptGeminiModelResponse(raw);
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const note = adapted.notes.find((entry) => entry.code === "EXPR_ESCAPE_NORMALIZED");
    expect(note?.path).toBe("transitions[9].guards[2]");

    const meta = JSON.parse(readFileSync(resolve(REPO_ROOT, "fixtures/extract/shopping.raw-request-12.meta.json"), "utf8")) as {
      neutralLabel: string;
      modelId: string;
      recordings: Array<{ recordingId: string; durationMs: number }>;
      extractedAt: string;
      geminiModel: string;
      promptVersion?: string;
    };
    const wrapped = wrapAndValidate(raw, {
      neutralLabel: meta.neutralLabel,
      modelId: meta.modelId,
      recordings: meta.recordings,
      extractedAt: new Date(meta.extractedAt),
      model: meta.geminiModel,
      ...(meta.promptVersion === undefined ? {} : { promptVersion: meta.promptVersion }),
    });
    expect(wrapped.ok).toBe(true);
    if (wrapped.ok) expect(wrapped.digest).toBe("93fabcf0c7f12322fa386c4ee387d6edc106d89c508eec52472affcc96768ef7");
  });
});
