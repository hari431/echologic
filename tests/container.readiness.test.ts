import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const dockerfile = readFileSync(resolve(root, "Dockerfile"), "utf8");
const dockerignore = readFileSync(resolve(root, ".dockerignore"), "utf8");
const doc = readFileSync(resolve(root, "docs/EL-09-B.md"), "utf8");

describe("EL-09-B container readiness (static checks; Docker unavailable locally)", () => {
  it("builds reproducibly from the lockfile on Node 24 and runs the production app", () => {
    expect(dockerfile).toContain("FROM node:24-bookworm-slim AS builder");
    expect(dockerfile).toContain("RUN npm ci");
    expect(dockerfile).toContain("RUN npm run web:build");
    expect(dockerfile).toContain("FROM node:24-bookworm-slim AS runner");
    expect(dockerfile).toContain("npm prune --omit=dev");
    expect(dockerfile).toContain('CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3117", "-H", "0.0.0.0"]');
  });

  it("uses a non-root runtime user and excludes development tooling from the runtime image", () => {
    expect(dockerfile).toContain("useradd --system --uid 1001");
    expect(dockerfile).toContain("USER nextjs");
    expect(dockerfile).not.toContain("USER root");
    expect(dockerfile).not.toContain("playwright install");
    expect(dockerfile).not.toContain("chromium");
    expect(dockerfile).toContain("ECHOLOGIC_MODE=public");
    expect(dockerfile).not.toContain("GEMINI_API_KEY=");
  });

  it("declares persistent data volume, ephemeral uploads and a readiness healthcheck", () => {
    expect(dockerfile).toContain("VOLUME [\"/app/data\"]");
    expect(dockerfile).toContain("ECHOLOGIC_DATA_DIR=/app/data");
    expect(dockerfile).toContain("HEALTHCHECK");
    expect(dockerfile).toContain("/api/health");
    expect(dockerfile).toContain("EXPOSE 3117");
  });

  it("excludes secrets, runtime data, recordings, build artifacts and tests via .dockerignore", () => {
    for (const entry of ["node_modules", ".next", ".git", ".env", ".env.*", "data", "uploads", "recordings-local", "tests", "*.log"]) {
      expect(dockerignore.split(/\r?\n/)).toContain(entry);
    }
  });

  it("documents startup, storage, single-instance constraints and the Docker verification limitation", () => {
    expect(doc).toContain("docker build -t echologic:el09b .");
    expect(doc).toContain("Persistent volume: `/app/data`");
    expect(doc).toContain("single instance");
    expect(doc).toContain("Docker is unavailable");
    expect(doc).toContain("not verified");
    expect(doc).toContain("Provider-side file retention limitation");
    expect(doc).toContain("ECHOLOGIC_SESSION_SECRET");
  });
});
