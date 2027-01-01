#!/usr/bin/env node
/**
 * EL-OPS-01 self-test. Exercises the Windows lifecycle controls on isolated ports
 * (never 3117) and proves that no Gemini generation request is made.
 *
 * Usage: node tools/ops/selftest.mjs [--port 3299] [--conflict-port 3298]
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
function option(name, fallback) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
}
const PORT = Number.parseInt(option("port", "3299"), 10);
const CONFLICT_PORT = Number.parseInt(option("conflict-port", "3298"), 10);
if (PORT === 3117 || CONFLICT_PORT === 3117 || PORT === CONFLICT_PORT) {
  console.error("Self-test refuses to use port 3117 or duplicate ports.");
  process.exit(2);
}

const OPS_DIR = path.join(ROOT, "data", "ops");
const STATE_FILE = path.join(OPS_DIR, `echologic-${PORT}.json`);
const CONFLICT_STATE_FILE = path.join(OPS_DIR, `echologic-${CONFLICT_PORT}.json`);
const USAGE_LOG = path.join(ROOT, "data", "extraction-usage.jsonl");
const STATUS_URL = `http://127.0.0.1:${PORT}/api/status`;

let passed = 0;
const failures = [];
let currentStep = "";

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? `\n      ${String(detail).split("\n").join("\n      ")}` : ""}`);
  }
}

function step(title) {
  currentStep = title;
  console.log(`\n== ${title} ==`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runBat(name, args = [], env = {}) {
  const bat = path.join(ROOT, name);
  const commandLine = [bat, ...args].map((part) => (part.includes(" ") ? `"${part}"` : part)).join(" ");
  const result = spawnSync(commandLine, {
    shell: true,
    cwd: os.tmpdir(),
    env: { ...process.env, ECHOLOGIC_NO_PAUSE: "1", ECHOLOGIC_NO_BROWSER: "1", ...env },
    encoding: "utf8",
    timeout: 420_000,
    windowsHide: true,
  });
  return {
    code: result.status,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    error: result.error,
  };
}

function readState() {
  if (!existsSync(STATE_FILE)) return null;
  return JSON.parse(readFileSync(STATE_FILE, "utf8"));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => server.close(() => resolve(true)));
  });
}

async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return { ok: response.ok, status: response.status, body: await response.json() };
  } catch (error) {
    return { ok: false, error: error?.cause?.code ?? error?.name ?? "unreachable" };
  }
}

function usageSnapshot() {
  if (!existsSync(USAGE_LOG)) return { exists: false, count: 0 };
  const lines = readFileSync(USAGE_LOG, "utf8").split("\n").filter((line) => line.trim() !== "");
  return { exists: true, count: lines.length };
}

function writeFakeState(pid, processStartTime) {
  mkdirSync(OPS_DIR, { recursive: true });
  writeFileSync(
    STATE_FILE,
    `${JSON.stringify(
      {
        pid,
        port: PORT,
        host: "127.0.0.1",
        rootDir: ROOT,
        processStartTime,
        commandLine: "C:\\bogus\\node.exe next start -p " + PORT,
        startedAt: new Date().toISOString(),
        url: `http://127.0.0.1:${PORT}`,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

const usageBefore = usageSnapshot();
const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
let dummyServer = null;
let runningPid = null;

try {
  for (const port of [PORT, CONFLICT_PORT]) {
    if (!(await isPortFree(port))) {
      throw new Error(`Isolated test port ${port} is already in use. Free it or pass --port/--conflict-port.`);
    }
  }

  step("1. status when nothing is running");
  {
    const res = runBat("status.bat", ["--port", String(PORT)]);
    check("status exits 1 while stopped", res.code === 1, `code ${res.code}\n${res.out}`);
    check("status reports STOPPED", res.out.includes("STOPPED"), res.out);
    check("status reports Gemini key configuration", res.out.includes("Gemini API key"), res.out);
    check("status reports generation budget", res.out.includes("Generation budget"), res.out);
  }

  step("2. first start (builds if needed, no browser)");
  {
    const res = runBat("start.bat", ["--port", String(PORT), "--no-browser"]);
    check("start exits 0", res.code === 0, `code ${res.code}\n${res.error ?? ""}\n${res.out}`);
    check("start reports readiness", res.out.includes("is ready on"), res.out);
    check("browser launch skipped in test mode", res.out.includes("Browser launch skipped"), res.out);
    const state = readState();
    check("state file written with PID", state !== null && Number.isInteger(state?.pid), JSON.stringify(state));
    runningPid = state?.pid ?? null;
    const status = await probe(STATUS_URL);
    check("GET /api/status answers 200", status.ok && status.status === 200, JSON.stringify(status));
    check("startup log exists", existsSync(path.join(OPS_DIR, "logs", "startup.log")));
    check("server stdout log exists", existsSync(path.join(OPS_DIR, "logs", `server-${PORT}.out.log`)));
  }

  step("3. status while running");
  {
    const res = runBat("status.bat", ["--port", String(PORT)]);
    check("status exits 0 while healthy", res.code === 0, `code ${res.code}\n${res.out}`);
    check("status shows RUNNING", res.out.includes("RUNNING"), res.out);
    check("status shows the port", res.out.includes(`: ${PORT}`), res.out);
    check("status shows the PID", runningPid !== null && res.out.includes(String(runningPid)), res.out);
    check("status shows healthy endpoint", res.out.includes("Health          : OK"), res.out);
    check("status shows Gemini key status but no value", res.out.includes("Gemini API key") && !/AIza[0-9A-Za-z_-]{10,}/.test(res.out), res.out);
    check("status shows remaining budget", /Generation budget: \d+ of \d+ generation requests remaining/.test(res.out), res.out);
  }

  step("4. duplicate start is refused");
  {
    const before = readState();
    const res = runBat("start.bat", ["--port", String(PORT), "--no-browser"]);
    check("duplicate start exits 0", res.code === 0, `code ${res.code}\n${res.out}`);
    check("duplicate start says already running", res.out.includes("already running"), res.out);
    check("duplicate start keeps the same PID", readState()?.pid === before?.pid, `${before?.pid} -> ${readState()?.pid}`);
    const status = await probe(STATUS_URL);
    check("original server still healthy", status.ok, JSON.stringify(status));
    const count = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*-p ${PORT}*' }).Count`,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    check("exactly one server process for the port", Number.parseInt(count.stdout.trim(), 10) === 1, count.stdout);
  }

  step("5. restart replaces the server");
  {
    const oldPid = readState()?.pid;
    const res = runBat("restart.bat", ["--port", String(PORT), "--no-browser"]);
    check("restart exits 0", res.code === 0, `code ${res.code}\n${res.out}`);
    check("restart stops the old instance", res.out.includes("EchoLogic stopped"), res.out);
    const newPid = readState()?.pid;
    check("restart started a new PID", Number.isInteger(newPid) && newPid !== oldPid, `${oldPid} -> ${newPid}`);
    check("old PID is gone", oldPid !== undefined && !isAlive(oldPid), `PID ${oldPid} still alive`);
    runningPid = newPid ?? runningPid;
    const status = await probe(STATUS_URL);
    check("restarted server is healthy", status.ok, JSON.stringify(status));
  }

  step("6. stop shuts down only the managed server");
  {
    const pid = readState()?.pid;
    const res = runBat("stop.bat", ["--port", String(PORT)]);
    check("stop exits 0", res.code === 0, `code ${res.code}\n${res.out}`);
    check("stop reports the server stopped", res.out.includes("EchoLogic stopped"), res.out);
    check("PID exited", pid !== undefined && !isAlive(pid), `PID ${pid} still alive`);
    check("port released", await isPortFree(PORT));
    check("state file removed", !existsSync(STATE_FILE));
    check("unrelated sleeper process survived", isAlive(sleeper.pid));
    runningPid = null;
    const again = runBat("stop.bat", ["--port", String(PORT)]);
    check("second stop exits 0", again.code === 0, `code ${again.code}\n${again.out}`);
    check("second stop reports not running", again.out.includes("not running"), again.out);
  }

  step("7. stale PID file handling");
  {
    writeFakeState(sleeper.pid, new Date(Date.now() - 3_600_000).toISOString());
    const status = runBat("status.bat", ["--port", String(PORT)]);
    check("status flags the stale state file", status.out.includes("STALE"), status.out);
    const stop = runBat("stop.bat", ["--port", String(PORT)]);
    check("stop ignores stale state", stop.code === 0 && stop.out.includes("Ignoring stale state file"), `code ${stop.code}\n${stop.out}`);
    check("unrelated node process was not killed", isAlive(sleeper.pid));
    check("stale state file removed", !existsSync(STATE_FILE));

    writeFakeState(sleeper.pid, new Date(Date.now() - 3_600_000).toISOString());
    const start = runBat("start.bat", ["--port", String(PORT), "--no-browser"]);
    check("start clears stale state and starts", start.code === 0 && start.out.includes("Removing stale state file"), `code ${start.code}\n${start.out}`);
    const newPid = readState()?.pid;
    check("new server PID differs from stale PID", Number.isInteger(newPid) && newPid !== sleeper.pid, `${sleeper.pid} -> ${newPid}`);
    check("unrelated node process still alive after start", isAlive(sleeper.pid));
    runningPid = newPid ?? null;
    const cleanupStop = runBat("stop.bat", ["--port", String(PORT)]);
    check("cleanup stop exits 0", cleanupStop.code === 0, `code ${cleanupStop.code}\n${cleanupStop.out}`);
    check("cleanup stop removed state", !existsSync(STATE_FILE));
    runningPid = null;
  }

  step("8. unrelated process holding the port");
  {
    dummyServer = net.createServer();
    await new Promise((resolve, reject) => {
      dummyServer.once("error", reject);
      dummyServer.listen({ port: CONFLICT_PORT, host: "127.0.0.1", exclusive: true }, resolve);
    });
    const start = runBat("start.bat", ["--port", String(CONFLICT_PORT), "--no-browser"]);
    check("start refuses the occupied port", start.code === 1, `code ${start.code}\n${start.out}`);
    check("start names the conflicting owner", start.out.includes("already in use") && start.out.includes(`PID ${process.pid}`), start.out);
    check("no state written for conflict port", !existsSync(CONFLICT_STATE_FILE));
    const stop = runBat("stop.bat", ["--port", String(CONFLICT_PORT)]);
    check("stop refuses to kill the unrelated owner", stop.code === 1 && stop.out.includes("Refusing to stop"), `code ${stop.code}\n${stop.out}`);
    check("unrelated listener is still running", dummyServer.listening);
    const status = runBat("status.bat", ["--port", String(CONFLICT_PORT)]);
    check("status reports the foreign port owner", status.out.includes("not managed by these scripts"), status.out);
    await new Promise((resolve) => dummyServer.close(resolve));
    dummyServer = null;
  }

  step("9. zero Gemini generation requests");
  {
    const usageAfter = usageSnapshot();
    check(
      "persisted usage records unchanged",
      usageAfter.exists === usageBefore.exists && usageAfter.count === usageBefore.count,
      `before ${JSON.stringify(usageBefore)} after ${JSON.stringify(usageAfter)}`,
    );
    check("no usage log was created in this worktree", !usageAfter.exists || usageAfter.count === usageBefore.count);
  }
} catch (error) {
  failures.push(`unexpected error: ${error?.message ?? error}`);
  console.error(`\nUNEXPECTED ERROR during ${currentStep}:`, error);
} finally {
  if (runningPid !== null && isAlive(runningPid)) {
    spawnSync("taskkill.exe", ["/PID", String(runningPid), "/T", "/F"], { windowsHide: true });
  }
  if (existsSync(STATE_FILE)) rmSync(STATE_FILE, { force: true });
  if (existsSync(CONFLICT_STATE_FILE)) rmSync(CONFLICT_STATE_FILE, { force: true });
  if (dummyServer !== null) await new Promise((resolve) => dummyServer.close(resolve));
  if (isAlive(sleeper.pid)) sleeper.kill();
  await sleep(200);
}

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length > 0) {
  console.log("Failures:");
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
