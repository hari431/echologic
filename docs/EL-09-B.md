# EL-09-B — Public Deployment Security and Container Readiness

**Status:** application-layer hardening complete and regression-tested; **not deployed**, and the
container image was **not executed locally because Docker is unavailable on this machine**. No Gemini
generation request was made and the durable generation budget was neither increased nor reset.
Public-mode readiness is therefore reported as **conditional**, not as proven production readiness.

Repository baseline: `main` after EL-03-R06 (`29f3403`). This change adds explicit local/public
operating modes, anonymous session isolation, mutation lockdown, request/resource controls,
privacy headers, a production Dockerfile and automated security regression coverage.

## 1. Operating modes

`ECHOLOGIC_MODE` selects the operating mode:

| Mode | Behaviour |
|---|---|
| `local` (default) | Preserves all existing local development workflows, lifecycle scripts, shared runtime registry/evidence, mutation subprocess execution, full diagnostics and full status. |
| `public` | Grants judges access without payment, registration or an administrator password. Issues signed anonymous session cookies, isolates models/evidence per session, disables mutation execution and raw diagnostics, minimizes status, applies stricter quotas/rates/limits and fails closed when configuration is incomplete. |

Public mode fails closed (HTTP 503 `public-configuration-incomplete`, `/api/health` returns 503) when
`ECHOLOGIC_SESSION_SECRET` is absent, shorter than 32 characters or a placeholder, or when an
unrecognised mode value is supplied. There is no default session secret in the repository or image.

Required public configuration:

| Variable | Required | Meaning |
|---|---|---|
| `ECHOLOGIC_SESSION_SECRET` | yes | ≥ 32-character random secret used to HMAC-sign anonymous session identifiers. |
| `ECHOLOGIC_PUBLIC_ORIGIN` | recommended | Bare public origin (for example `https://example.example`) accepted by same-origin checks behind a reverse proxy. |
| `ECHOLOGIC_DATA_DIR` | no | Persistent data root (default `./data`; `/app/data` in the container). |
| `GEMINI_API_KEY` | host-supplied | Server-side Gemini credential. Never returned by any API. |

## 2. EL-09-A findings and remediation decisions

No standalone `docs/EL-09-A.md` existed in the repository when EL-09-B started. The pre-change
security review findings (recorded here as the EL-09-A baseline) and their remediation:

| ID | EL-09-A finding | EL-09-B remediation |
|---|---|---|
| F1 | No operating-mode distinction; every API assumed a trusted local client. | Added `src/server/operating-mode.ts`; public requests fail closed without security configuration; local behaviour preserved. |
| F2 | Imported/extracted models and scenario evidence lived in one shared runtime store, with no per-session ownership checks and enumeration across users was possible. | Signed anonymous session cookie (HMAC-SHA256, `HttpOnly`, `SameSite=Lax`, `Secure` in public HTTPS); per-session registry and evidence directories; scoped model lookup on simulate/scenario/verification; reference models globally readable and immutable. |
| F3 | `/api/mutations/run` spawned a subprocess in every mode with the full inherited environment and a fixed output file. | Public mode returns 403 `mutation-run-disabled` before spawning; local mode uses a minimal environment allowlist, a unique per-run output file, an in-process busy lock and sanitized errors. |
| F4 | Request-size enforcement trusted `Content-Length`; media duration trusted client input. | Stream-counted byte limits reject chunked bodies; server-side WebM/MP4 metadata parsing validates real duration and container; public aggregate file/duration limits. |
| F5 | Client identity used the untrusted `x-forwarded-for` header; no same-origin checks; no route-specific rate limits/concurrency or simulation/verification workload bounds. | Removed forwarded-IP trust (session key in public, fixed local key); Origin/Sec-Fetch-Site validation on all mutating routes; per-route rate/concurrency guards; simulation step and verification workload caps. |
| F6 | Public status exposed model name, prompt version and usage entries; raw diagnostics were enabled by default; no security headers/CSP/health endpoint; stale uploads were not swept. | Public status returns only mode, extraction availability and budget totals; raw diagnostics disabled in public mode; cleanup of stale `echologic-extract-*` directories that preserves active requests and unrelated files; CSP and security headers in `next.config.mjs`; `/api/health` readiness endpoint. |
| F7 | Registry, evidence, diagnostics and usage-log disk consumption had no aggregate bounds. | Session TTL/count/model/evidence/byte quotas; diagnostics total-size cap plus retention; usage-ledger size cap that fails closed; session pruning; per-run scratch cleanup. |

## 3. Security controls implemented

### 3.1 Anonymous session identities and isolation

- Session ID: 16 random bytes (32 hex); cookie value is `<id>.<HMAC-SHA256(id)>`, verified with a
  timing-safe comparison. Tampered, forged or expired cookies are discarded and a fresh identity is
  issued, which cannot read another session's resources.
- Session state lives under `data/sessions/<sessionId>/` (`model-registry/`, `evidence/`), so models
  and evidence survive server restarts while remaining isolated.
- Built-in reference models and committed historical reports remain readable to everyone.
- Registry and evidence stores used by public APIs are rooted at the caller's session directory:
  cross-session read, write, verification and enumeration requests return 404 (unknown or foreign
  model) without confirming existence.
- Public scenario-evidence writes reject built-in/reference model ids (403
  `reference-model-immutable`) and reject overwriting an existing session evidence bundle (409
  `evidence-already-saved`).
- Retention: sessions older than 24 hours are pruned (opportunistically, at most once per minute),
  and the session count is capped at 200 by evicting the oldest. Per-session quotas: 4 models,
  3 evidence bundles, 4 MB total.

### 3.2 Mutation execution security

- Public mode unconditionally refuses `/api/mutations/run` (`403 mutation-run-disabled`) after
  fail-closed configuration and same-origin checks; direct API calls cannot bypass in-process or
  external UI guards.
- Public library reports mark every mutation report `runnable: false` and label the synthetic suite
  as historical evidence, so the UI retains reports as read-only demonstrations.
- Local mode preserves execution with a minimal subprocess environment allowlist (no application
  secrets, no `NODE_OPTIONS`, no arbitrary host variables), a unique output path under
  `data/mutation-runs/<requestId>.json`, an in-process concurrency lock (409 when busy), scratch
  cleanup, and error responses that omit subprocess stderr and paths.

### 3.3 Resource and abuse controls

| Control | Public value | Local value |
|---|---|---|
| Max recordings per request | 4 | 8 |
| Max per-recording bytes | 20 MB | 100 MB |
| Max aggregate recording bytes | 50 MB | bounded by per-file limit × 8 |
| Max recording duration | 60 s | 180 s |
| Max aggregate duration | 180 s | n/a |
| Max import body | 1 MB | 2 MB |
| Max evidence body | 1 MB | 4 MB |
| Max simulate/scenario body | 32 KB / 16 KB | 512 KB / 64 KB |
| Max simulation steps | 200 | 2000 |
| Max verification scenarios / steps | 80 / 1200 | 400 / 6000 |
| Rate limits (per session) | extract 3/min (10/day), import 5/min, simulate/scenario 30/min, verify 10/min | higher local equivalents |
| Concurrency | extract 1, import 2, simulate/scenario 2, verify 1 | same caps |
| Session model / evidence / byte quota | 4 / 3 / 4 MB | n/a (shared local store) |
| Usage ledger cap | 4 MB (fail closed) | 64 MB |

- Actual request bodies are counted while streaming; requests without `Content-Length` cannot exceed
  the cap and are cancelled at the limit.
- Public extraction requires the server to parse the WebM/MP4 container panel (EBML `Duration` /
  MP4 `mvhd`) and rejects missing/unverifiable metadata (`MEDIA_METADATA_UNVERIFIED`); client
  durations are never trusted. Local mode keeps legacy acceptance if metadata is absent.
- Route limits are keyed by the signed session identity in public mode and a fixed local key in local
  mode. `x-forwarded-for` is ignored entirely.
- Mutating requests require a matching `Origin` or `Sec-Fetch-Site: same-origin`; public mode rejects
  headerless mutating calls (403 `cross-origin-request-blocked`).
- Quota/resource failures return clear 413/429 responses naming the limit or quota.

### 3.4 Privacy, headers and health

- Gemini credentials remain server-side only; `/api/status` in public mode omits model name, prompt
  version and usage entries, returning only mode, key-present boolean and budget totals.
- Raw-response diagnostics are disabled in public mode regardless of `EXTRACTION_DIAGNOSTICS`; the
  local diagnostics store also has a 64 MB total cap and 14-day retention.
- Stale-upload cleanup removes only `echologic-extract-*` directories older than 2 hours and never
  removes active requests or unrelated files; the extraction pipeline still deletes temp recordings
  after every request path.
- Global headers: CSP (`default-src 'self'`, `frame-src 'self'`, `frame-ancestors 'self'`, no
  objects), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy:
  no-referrer`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin`. Same-origin demo
  iframes continue to work.
- `GET /api/health` checks configuration and persistent-storage writability (200 ready, 503
  not-ready) without exposing secrets.

### 3.5 Provider-side file retention limitation

Uploaded recordings are written to a temporary directory, attached to the Gemini request and deleted
by the extraction pipeline after the request completes. Google's Gemini Files API still stores the
uploaded media on the provider side according to its own retention/deletion policy; deleting local
files cannot revoke provider-side copies immediately. Public deployment should keep recordings
non-sensitive, document provider retention, and rely on provider-side deletion/expiry guarantees.
No paid service or additional storage is introduced.

## 4. Container readiness

### 4.1 Dockerfile and image contents

`Dockerfile` is a two-stage build on `node:24-bookworm-slim`:

- Builder: `npm ci`, copies application sources/assets, runs `npm run web:build`.
- Runner: production dependencies only (`npm prune --omit=dev`; no Playwright browsers, no `tsx`,
  `typescript` or `vitest`), copies `.next`, public lab, fixtures, reports and third-party assets,
  runs as non-root `nextjs` (UID 1001), exposes port 3117, defines a `HEALTHCHECK` against
  `/api/health`, and defaults to `ECHOLOGIC_MODE=public`.
- `.dockerignore` excludes `node_modules`, `.next`, `.git`, `.env*`, `data`, `uploads`,
  `recordings-local`, reports scratch output, tests, docs and logs.

### 4.2 Persistent storage and temporary storage

- Persistent volume: `/app/data` (registry, sessions, evidence, diagnostics, durable budget,
  usage log). Mount a named volume or bind mount.
- Ephemeral temp: uploads are written below the OS temp directory (`TMPDIR`); use a bounded tmpfs or
  ephemeral disk (for example `--tmpfs /tmp:size=128m`) so one request cannot fill the host disk.
- The container runs as a single instance: rate/session-concurrency guards are in-process, and
  durable file locks assume one registry writer per data volume. Horizontal scaling requires a shared
  session store, shared rate limiter and shared storage locking, which are out of scope.

### 4.3 Local container startup (documented, not executed here)

```sh
docker build -t echologic:el09b .

docker run --rm -p 3117:3117 \
  -e ECHOLOGIC_MODE=public \
  -e ECHOLOGIC_SESSION_SECRET="$(openssl rand -hex 32)" \
  -e ECHOLOGIC_PUBLIC_ORIGIN="http://localhost:3117" \
  -e GEMINI_API_KEY="<server-side key>" \
  -v echologic-data:/app/data \
  --tmpfs /tmp:size=128m \
  echologic:el09b
```

For local-mode development inside the container, override `ECHOLOGIC_MODE=local`; however the
runtime image intentionally excludes Playwright and development tools, so mutation lab and browser
verification remain host-side development workflows.

### 4.4 Upload, proxy and timeout compatibility

- Public request cap is 50 MB aggregate + 2 MB multipart overhead; reverse proxies must allow at
  least ~52 MB request bodies (or the configured public bound) and streaming uploads.
- Extraction can take up to the route's `maxDuration = 300 s` (plus provider upload/processing time);
  proxy read/idle timeouts should be at least 310 seconds, with request buffering disabled where
  possible.
- `/api/health` should be used for container/orchestrator readiness probes instead of `/api/status`.

### 4.5 Docker availability limitation

The local machine has no `docker` executable (`docker --version` returned command not found), and
container runtime software was not installed without approval. Therefore the image build, container
startup, healthcheck and volume behaviour are **not verified**. The Dockerfile/.dockerignore are
covered only by static regression checks.

## 5. Validation evidence

All commands were run on the local Windows device workspace after the changes:

| Check | Result |
|---|---|
| `npm test` | **28 test files, 358 tests passed** (331 baseline preserved + 22 security regressions + 5 static container checks) |
| `npm run typecheck` | passed |
| `npm run build` | passed |
| `npm run web:build` | passed (Next.js 16.5.3, production bundle) |
| Browser verification (`tools/web/verify-ui.mjs` against a local production server) | **141/141 checks passed**, no console errors, all eight sections responsive, demo iframe loads |
| Public-mode browser smoke (local production server, `ECHOLOGIC_MODE=public`) | health ready, session cookie `HttpOnly`, library public mode with 4 reference models, all mutation reports non-runnable, no `Run selected` control, no console errors, CSP/security headers present |
| Lifecycle checks (`node tools/ops/selftest.mjs`) | **53 checks passed, 0 failed** |
| Gemini generation requests | **0**; durable usage ledger unchanged; budget untouched |
| Docker build / run | **not run** — Docker unavailable |

New automated regression coverage in `tests/security.public.test.ts` (22 tests) covers:
cross-session model and evidence access; reference artifact immutability; direct public mutation
calls; session identity tampering/forgery; oversized bodies with and without `Content-Length`;
malformed JSON/multipart; WebM/MP4 metadata validation and duration limits; route rate limits and
concurrency caps; origin validation; per-session quotas and retention; stale upload cleanup;
credential/response secrecy; public/local separation; on-disk persistence across handler restarts;
and existing local workflows (import, simulate, scenario, verification listing, status).
`tests/container.readiness.test.ts` adds static image/config safeguards.

## 6. Verdicts and remaining deployment blockers

- **Security verdict: PASS for the application-layer controls implemented here.** All mandatory
  server-side controls listed in Phases 1–4 are implemented and covered by automated regressions;
  mutation execution is disabled and non-bypassable in public mode, session isolation is enforced
  server-side, body/metadata/quota/origin/rate limits are active, and no secret is exposed in public
  responses. This is a local validation, not an independent penetration test.
- **Local-mode verdict: PASS.** Existing tests, lifecycle self-test, browser verification, build and
  local mutation routing remain functional; no local mode behaviour was removed.
- **Public-mode verdict: CONDITIONALLY READY — do not claim full public deployment readiness yet.**
  The application controls are verified locally, but external deployment, HTTPS termination,
  reverse-proxy upload/timeout configuration, host secret injection and container execution remain
  unverified. Remaining blockers:
  1. No Docker runtime on this machine; image build/run/healthcheck unverified.
  2. No actual public deployment or tunnel (explicitly out of scope); TLS/HTTPS, secure cookies and
     proxy limits must be verified in the hosting environment.
  3. The live Gemini extraction path was not exercised in public mode (zero generation requests
     constraint); provider capacity/quota and provider-side file retention remain operational risks.
  4. Single-instance only: horizontal scaling needs shared session/rate state and shared storage
     locking.
  5. Public runtime image excludes Playwright/dev tooling, so mutation lab and browser harnesses must
     stay in local development/CI environments.
- **Container-readiness verdict: FILES READY, EXECUTION UNVERIFIED.** Dockerfile, `.dockerignore`,
  volume/tmpfs guidance, non-root user, health check and single-instance constraints are documented
  and statically tested; the image has not been built or run locally because Docker is unavailable.
