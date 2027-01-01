# EL-OPS-01 — Windows Lifecycle Controls

**Status: complete (self-tested on an isolated port).** EchoLogic now ships four double-clickable
Windows batch launchers — `start.bat`, `stop.bat`, `restart.bat` and `status.bat` — that start the
Testing Laboratory on port 3117, wait for it to become ready, open the browser, stop only the server
they own, and report health, PID, Gemini key configuration and the remaining generation budget.
No PowerShell commands need to be typed; no API key is ever printed; and the controls make **zero**
Gemini generation requests. EL-03-R02 added repository-root `.env.local` support: the lifecycle
scripts read it for key-presence and budget display, Next.js loads it on the server, and the CLI
uses the same loader (`src/extract/env.ts`). `.env.local` is git-ignored; `.env.example` holds
placeholders only.

## 1. Quick start

Double-click in the repository root (works from any current directory, including shortcuts):

| File | Effect |
|---|---|
| `start.bat` | Builds if `.next/BUILD_ID` is missing, starts the production server on `http://127.0.0.1:3117`, waits for `GET /api/status` to answer, then opens the default browser. A second double-click is refused and just re-opens the browser. |
| `stop.bat` | Stops only the EchoLogic server recorded in the per-port state file, after re-verifying that the PID is still that exact process. |
| `restart.bat` | Runs the verified stop, then the normal start. |
| `status.bat` | Shows runtime state, URL/port, PID, health latency, Gemini key configuration (never the value) and generation budget remaining. |

Each launcher keeps its console window open at the end (`pause`) so messages can be read. Set
`ECHOLOGIC_NO_PAUSE=1` to suppress that in scripted use.

## 2. Files

| File | Role |
|---|---|
| `start.bat`, `stop.bat`, `restart.bat`, `status.bat` | Thin `cmd.exe` wrappers: resolve the repository root from `%~dp0`, check that `node` is on `PATH`, and call the lifecycle manager with `%*`. |
| `tools/ops/echologic-ops.mjs` | The lifecycle manager: state file, lock, process identity checks, port conflict detection, build-on-demand, detached server spawn, readiness polling, stop/restart/status. |
| `tools/ops/selftest.mjs` | Repeatable validation harness (53 checks) that drives the real `.bat` files on isolated ports. |

No extraction, compiler, simulator or UI code was modified. The server is started exactly as
`package.json`'s `web:start` does (`next start -p 3117`), with `-H 127.0.0.1` to keep it on loopback.

## 3. Commands, options and exit codes

```
start.bat   [--port N] [--host H] [--no-browser] [--build]
stop.bat    [--port N]
restart.bat [--port N] [--host H] [--no-browser] [--build]
status.bat  [--port N]
```

| Option / variable | Default | Meaning |
|---|---|---|
| `--port N` / `ECHOLOGIC_PORT` | `3117` | Listen port. State, logs and lock files are kept per port. |
| `--host H` / `ECHOLOGIC_HOST` | `127.0.0.1` | Bind address. |
| `--no-browser` / `ECHOLOGIC_NO_BROWSER=1` | off | Skip opening the browser. |
| `--build` | off | Force `next build --webpack` even when `.next/BUILD_ID` exists. |
| `ECHOLOGIC_READY_TIMEOUT_MS` | `120000` | Readiness wait before an unresponsive instance is stopped. |
| `GEMINI_API_KEY` (process env or `.env.local` / `.env.development.local` / `.env`) | unset | Only its presence is checked; the value is never logged or printed. |
| `GEMINI_MAX_GENERATION_REQUESTS` | `6` | Budget limit used for the offline (stopped) status calculation. |

Exit codes: `start`/`stop`/`restart` return `0` on success and `1` on a refused or failed operation;
`status` returns `0` only when a managed server is running and healthy, `1` when stopped or
unhealthy; `2` for an invalid argument.

## 4. Status output

Real output captured on the isolated test port:

```
EchoLogic lifecycle status
  Worktree        : C:\Muni\echologic-el-ops-01
  Runtime         : RUNNING (managed by these scripts)
  URL             : http://127.0.0.1:3299
  Port            : 3299 (loopback 127.0.0.1)
  PID             : 29484
  Started         : 2027-01-01T13:00:56.250Z (up 1s)
  State file      : C:\Muni\echologic-el-ops-01\data\ops\echologic-3299.json
  Health          : OK - GET /api/status answered 200 in 45 ms
  Model / prompt  : gemini-3.8-flash / el03-extract-v1
  Gemini API key  : NOT CONFIGURED (extraction disabled; offline features working)
  Generation budget: 6 of 6 generation requests remaining (0 used)
  Logs            : ...\data\ops\logs\startup.log
                    ...\data\ops\logs\server-3299.out.log
                    ...\data\ops\logs\server-3299.err.log
```

While running, key status and budget come from the server's own `GET /api/status` response. When
stopped, they are derived offline from the environment/`.env*` presence and from
`data/extraction-usage.jsonl` using the same counting rule as the server (every `extract`/`repair`
record is one generation request). Stale state files and foreign port owners are called out
explicitly in the status report.

## 5. Safety model

- **State file per port:** `data/ops/echologic-<port>.json` records PID, port, host, repository
  root, the OS process creation time and the command line. `data/` is git-ignored.
- **Identity before stopping:** `stop` and `restart` only terminate a PID whose OS record still
  matches all of — `node.exe`, the recorded creation time (±1.5 s, PID-reuse guard, read from
  `Win32_Process` via PowerShell CIM), and a command line containing this repository root, `next`
  and `-p <port>`. Nothing else is ever killed; there is no `taskkill /IM node.exe` anywhere.
- **Owned children only:** a verified server is stopped with `taskkill /PID <pid> /T /F`, which
  targets that process tree only.
- **Duplicate prevention:** a start whose state file still verifies as owned reports "already
  running" (re-opening the browser) and spawns nothing. A per-port lock file
  (`data/ops/echologic-<port>.lock`, stale after 60 s) rejects concurrent lifecycle commands.
- **Occupied ports:** if the port is busy and the owner is not the verified EchoLogic server, start
  and stop both refuse, report the owning PID and image name, and leave that process untouched.
- **Stale PID files:** a missing process, a reused PID, a corrupt state file or a mismatched command
  line is reported as stale; the state file is removed and the command proceeds without killing
  anything.
- **Configuration and usage preserved:** `.env*` and `data/extraction-usage.jsonl` are only read,
  never rewritten or deleted; stopping leaves every persisted record intact.
- **Zero Gemini calls:** the controls only ever issue `GET /api/status`, which reports the budget
  without consuming it. The self-test asserts the usage log is unchanged after the full run.

## 6. Logs

All runtime artifacts live under `data/ops/` (git-ignored, preserved across restarts):

| File | Content |
|---|---|
| `logs/startup.log` | Lifecycle events: starts, readiness, stops, stale-state and conflict notices. Rotates to `startup.log.1` above 5 MB. |
| `logs/error.log` | Every failed start/stop/conflict decision with timestamp and port. Rotates likewise. |
| `logs/build.log` | Output of `npm ci` (if `node_modules` is missing) and `next build --webpack`, with a start banner per build. |
| `logs/server-<port>.out.log` / `server-<port>.err.log` | Captured stdout/stderr of the detached Next.js server. |

## 7. Validation

`node tools/ops/selftest.mjs` drives the real `.bat` files from an unrelated working directory
(`%TEMP%`) on isolated ports `3299` (server) and `3298` (conflict), with the browser launch
disabled. It never touches port 3117 or the server already running there.

Result on 2027-01-01: **53 checks passed, 0 failed**, covering:

| # | Scenario | Checks |
|---|---|---|
| 1 | Status while stopped | exit 1, `STOPPED`, Gemini key status, budget |
| 2 | First start (build-on-demand) | exit 0, readiness, browser skipped, state file, `/api/status` 200, logs created |
| 3 | Status while running | RUNNING, port, PID, health OK with latency, key status without value, remaining budget |
| 4 | Duplicate start | refused, same PID, server healthy, exactly one server process for the port |
| 5 | Restart | old PID exited, new PID running and healthy |
| 6 | Stop | managed PID exited, port released, state removed, unrelated node process survived, second stop reports "not running" |
| 7 | Stale PID handling | status flags `STALE`; stop ignores stale state and does not kill an unrelated live node process; start clears stale state and starts; unrelated process still alive |
| 8 | Unrelated port conflict | start exits 1 and names the owner PID (the self-test's own listener); no state written; stop refuses (exit 1, "Refusing to stop"); status reports the foreign owner; listener still running |
| 9 | Zero Gemini requests | persisted usage log unchanged; no usage log created in the worktree |

The surrounding 3117 server (PID 25304 at validation time) stayed up untouched throughout.

## 8. Limitations

- **Windows only.** Process identity uses `Win32_Process` via `powershell.exe` CIM queries (no
  commands are typed by the user) and stops use `taskkill.exe`. On other platforms the manager exits
  with an explanatory error.
- **One managed instance per port.** Running two EchoLogic servers on the same port is impossible
  by design; a second port needs `--port` (or `ECHOLOGIC_PORT`).
- **Servers started outside these scripts are not adopted.** An EchoLogic server launched manually
  (for example `npm run web:start`) is reported as a foreign port owner and is never stopped here.
- **Browser auto-open is not exercised by the self-test** (it runs with `--no-browser` to avoid
  popping windows); the launch path is a single `cmd /c start "" <url>` call. Verify it once by
  double-clicking `start.bat`.
- **The production build is required.** The first `start.bat` on a clean checkout runs
  `next build --webpack` (logged to `data/ops/logs/build.log`), which adds build time before the
  browser opens. Subsequent starts reuse `.next/BUILD_ID` unless `--build` is passed.
- **No service, auto-restart or scheduled start.** If the server crashes while running, status will
  report it as unhealthy and stopped until `start.bat` is run again; there is no background watchdog.
- **Log retention is minimal:** each lifecycle log keeps one `.1` rotation above 5 MB; server
  stdout/stderr logs are appended without rotation.
- Identity verification depends on the local PowerShell CIM provider being available; if it cannot
  be queried, the manager refuses to stop anything and reports the PID as unverifiable.
