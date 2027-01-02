import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type CompactManifest = {
  recordingSet: string;
  generatedBy: string;
  verification: { minDwellMs: number; samplingFps: number };
  coverage: {
    presets: string[];
    presetsComplete: boolean;
    customBill: boolean;
    customTip: boolean;
    splitToggle: number;
    peoplePlus: boolean;
    peopleMinus: boolean;
    peopleInput: boolean;
  };
  observedStateChecks: { checked: number; failures: string[] };
  recordings: Array<{
    recordingId: string;
    neutralLabel: string;
    file: string;
    bytes: number;
    sha256: string;
    durationMs: number;
    sampledFrameCount: number;
    actionMarks: Array<{ action: string; dwellMs: number }>;
    readability: { readable: boolean; minDwellMs: number };
  }>;
};

const manifest = JSON.parse(
  readFileSync(resolve(process.cwd(), "fixtures/thirdparty/recordings.compact.manifest.json"), "utf8"),
) as CompactManifest;

describe("EL-03-R07 compact tip-calculator recordings", () => {
  it("declares three compact recordings at 1 fps with intact hash metadata", () => {
    expect(manifest.recordingSet).toBe("tip-calculator-compact-v1");
    expect(manifest.generatedBy).toBe("tools/thirdparty/record-compact.mjs");
    expect(manifest.verification.samplingFps).toBe(1);
    expect(manifest.recordings).toHaveLength(3);
    for (const recording of manifest.recordings) {
      expect(recording.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(recording.bytes).toBeGreaterThan(100_000);
      expect(recording.neutralLabel).not.toMatch(/tip|calculator/i);
      expect(recording.file).toMatch(/^recordings-local\/tip-calculator-compact\//);
      expect(recording.durationMs).toBeGreaterThanOrEqual(15_000);
      expect(recording.durationMs).toBeLessThanOrEqual(30_000);
      expect(recording.sampledFrameCount).toBeGreaterThanOrEqual(15);
      expect(recording.readability.readable).toBe(true);
      expect(recording.readability.minDwellMs).toBeGreaterThanOrEqual(1600);
      expect(recording.actionMarks.length).toBeGreaterThan(0);
      for (const mark of recording.actionMarks) expect(mark.dwellMs).toBeGreaterThanOrEqual(1600);
    }
  });

  it("preserves full tip-calculator control coverage and clean observed-state checks", () => {
    expect(manifest.coverage.presetsComplete).toBe(true);
    expect(manifest.coverage.presets).toEqual(["10", "15", "18", "20", "25"]);
    expect(manifest.coverage.customBill).toBe(true);
    expect(manifest.coverage.customTip).toBe(true);
    expect(manifest.coverage.splitToggle).toBeGreaterThanOrEqual(2);
    expect(manifest.coverage.peoplePlus).toBe(true);
    expect(manifest.coverage.peopleMinus).toBe(true);
    expect(manifest.coverage.peopleInput).toBe(true);
    expect(manifest.observedStateChecks.checked).toBe(19);
    expect(manifest.observedStateChecks.failures).toEqual([]);
  });
});
