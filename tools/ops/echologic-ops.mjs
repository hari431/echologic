#!/usr/bin/env node
/**
 * EchoLogic EL-OPS-01 lifecycle manager.
 *
 * Invoked by start.bat / stop.bat / restart.bat / status.bat. Manages exactly one
 * Next.js production server per port and refuses to touch any process it cannot prove
 * it owns. Runtime state, logs and PID records live under data/ops (git-ignored);
 * data/extraction-usage.jsonl and any .env* configuration are only ever read.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OPS_DIR = path.join(ROOT, "data", "ops");
const LOG_DIR = path.join(OPS_DIR, "logs");
const STARTUP_LOG = path.join(LOG_DIR, "startup.log");
const ERROR_LOG = path.join(LOG_DIR, "error.log");
const BUILD_LOG = path.join(LOG_DIR, "build.log");
const USAGE_LOG = path.join(ROOT, "data", "extraction-usage.jsonl");
const BUDGET_STATE = path.join(ROOT, "data", "generation-budget.json");
const NEXT_BIN = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const BUILD_ID = path.join(ROOT, ".next", "BUILD_ID");
const DEFAULT_PORT = 3117;
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_GENERATION_BUDGET = 6;
const LOG_ROTATE_BYTES = 5 * 1024 * 1024;
const READY_TIMEOUT_MS = Number.parseInt(process.env["ECHOLOGIC_READY_TIMEOUT_MS"] ?? "", 10) > 0
  ? Number.parseInt(process.env["ECHOLOGIC_READY_TIMEOUT_MS"], 10)
  : 120_000;
const STOP_TIMEOUT_MS = 15_000;

const argv = process.argv.slice(2);
const command = (argv[0] ?? "status").toLowerCase();

function flag(name) {
  return argv.includes(`--${name}`);
}

function option(name) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}

function parsePort(raw) {
  const value = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : null;
}

const port = parsePort(option("port") ?? process.env["ECHOLOGIC_PORT"] ?? String(DEFAULT_PORT));
if (port === null) {
  console.error("[EchoLogic] Invalid port. Use --port <1-65535> or ECHOLOGIC_PORT.");
  process.exit(2);
}
const host = option("host") ?? process.env["ECHOLOGIC_HOST"] ?? DEFAULT_HOST;
const url = `http://${host}:${port}`;
const statusUrl = `${url}/api/status`;

const STATE_FILE = path.join(OPS_DIR, `echologic-${port}.json`);
const LOCK_FILE = path.join(OPS_DIR, `echologic-${port}.lock`);
const SERVER_OUT_LOG = path.join(LOG_DIR, `server-${port}.out.log`);
const SERVER_ERR_LOG = path.join(LOG_DIR, `server-${port}.err.log`);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function rotateLog(file) {
  try {
    if (existsSync(file) && statSync(file).size > LOG_ROTATE_BYTES) {
      renameSync(file, `${file}.1`);
    }
  } catch {
    // A rotation failure never blocks lifecycle commands.
  }
}

function appendLog(file, line) {
  try {
    ensureDir(path.dirname(file));
    appendFileSync(file, `${line}\n`, "utf8");
  } catch {
    // Logging must never break a lifecycle command.
  }
}

function stamp() {
  return new Date().toISOString();
}

function logTag(tag, message) {
  return `${stamp()} [${tag}] [port ${port}] ${message}`;
}

function info(message) {
  console.log(`[EchoLogic] ${message}`);
  appendLog(STARTUP_LOG, logTag("info", message));
}

function warn(message) {
  console.warn(`[EchoLogic] ${message}`);
  appendLog(STARTUP_LOG, logTag("warn", message));
}

function fail(message) {
  console.error(`[EchoLogic] ${message}`);
  appendLog(ERROR_LOG, logTag("error", message));
}

function readState() {
  if (!existsSync(STATE_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    if (parsed === null || typeof parsed !== "object") return { corrupt: true };
    return parsed;
  } catch {
    return { corrupt: true };
  }
}

function writeState(state) {
  ensureDir(OPS_DIR);
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function removeState() {
  try {
    rmSync(STATE_FILE, { force: true });
  } catch {
    // Missing state is the desired end state.
  }
}

function acquireLock() {
  ensureDir(OPS_DIR);
  try {
    const fd = openSync(LOCK_FILE, "wx");
    writeFileSync(fd, `${process.pid} ${stamp()}\n`);
    closeSync(fd);
    return true;
  } catch {
    try {
      const age = Date.now() - statSync(LOCK_FILE).mtimeMs;
      if (age > 60_000) {
        rmSync(LOCK_FILE, { force: true });
        const fd = openSync(LOCK_FILE, "wx");
        writeFileSync(fd, `${process.pid} ${stamp()}\n`);
        closeSync(fd);
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
}

function releaseLock() {
  try {
    rmSync(LOCK_FILE, { force: true });
  } catch {
    // Nothing left to unlock.
  }
}

function runPowerShell(script, timeoutMs = 20_000) {
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { encoding: "utf8", windowsHide: true, timeout: timeoutMs },
  );
  if (result.error || result.status !== 0) return null;
  const text = (result.stdout ?? "").trim();
  return text === "" ? null : text;
}

function parseJson(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Reads the OS record for a PID: name, full command line and creation time (PID-reuse guard). */
function queryProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return { alive: false };
  const script = [
    "$ErrorActionPreference='Stop'",
    `$p = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=${pid}"`,
    "if ($null -eq $p) { '{\"alive\":false}' } else {",
    "  [pscustomobject]@{ alive=$true; pid=[int]$p.ProcessId; name=[string]$p.Name; commandLine=[string]$p.CommandLine; startTime=$p.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress",
    "}",
  ].join("\n");
  const parsed = parseJson(runPowerShell(script));
  if (parsed === null) {
    return isProcessAlive(pid) ? { alive: true, queryFailed: true, pid } : { alive: false };
  }
  return parsed;
}

/** Finds the process listening on the port, so conflicts can be reported without touching it. */
function queryPortOwner(portNumber) {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    `$c = Get-NetTCPConnection -LocalPort ${portNumber} -State Listen | Select-Object -First 1`,
    "if ($null -eq $c) { '{\"listening\":false}' } else {",
    `  $p = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($c.OwningProcess)"`,
    "  [pscustomobject]@{ listening=$true; pid=[int]$c.OwningProcess; name=[string]$p.Name; commandLine=[string]$p.CommandLine } | ConvertTo-Json -Compress",
    "}",
  ].join("\n");
  return parseJson(runPowerShell(script));
}

function describeOwner(owner) {
  if (owner === null || owner === undefined) return "an unknown process";
  if (owner.listening === false) return "no process";
  return `PID ${owner.pid} (${owner.name || "unknown"})`;
}

/** True when this process can bind the loopback port without a conflict. */
function isPortFree(portNumber) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen({ port: portNumber, host, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

/**
 * Decides whether the recorded state really describes the EchoLogic server we started.
 * A PID alone is never trusted: the OS creation time and the command line must match.
 */
function checkOwnership(state) {
  if (state === null) return { status: "none" };
  if (state.corrupt === true || !Number.isInteger(state.pid) || typeof state.rootDir !== "string") {
    return { status: "stale", reason: "state file is corrupt or incomplete" };
  }
  const proc = queryProcess(state.pid);
  if (proc.queryFailed === true) {
    return { status: "stale", reason: `cannot verify process identity for PID ${state.pid}` };
  }
  if (proc.alive !== true) {
    return { status: "stale", reason: `recorded PID ${state.pid} is no longer running` };
  }
  if (String(proc.name ?? "").toLowerCase() !== "node.exe") {
    return { status: "stale", reason: `PID ${state.pid} now belongs to ${proc.name}, not the EchoLogic server` };
  }
  const recordedStart = new Date(state.processStartTime ?? "").getTime();
  const actualStart = new Date(proc.startTime ?? "").getTime();
  if (!Number.isFinite(recordedStart) || !Number.isFinite(actualStart) || Math.abs(recordedStart - actualStart) > 1500) {
    return { status: "stale", reason: `PID ${state.pid} was reused by a different process` };
  }
  const commandLine = String(proc.commandLine ?? "").toLowerCase();
  const rootDir = state.rootDir.toLowerCase();
  const matchesRoot = commandLine.includes(rootDir);
  const matchesNext = commandLine.includes("next");
  const matchesPort = commandLine.includes(`-p ${state.port}`);
  if (!matchesRoot || !matchesNext || !matchesPort) {
    return { status: "stale", reason: `PID ${state.pid} is not the EchoLogic server started from ${state.rootDir}` };
  }
  return { status: "owned", process: proc };
}

async function probeStatus(timeoutMs = 2500) {
  const startedAt = Date.now();
  try {
    const response = await fetch(statusUrl, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) return { ok: false, httpStatus: response.status, latencyMs };
    const body = await response.json();
    return { ok: true, httpStatus: response.status, latencyMs, body };
  } catch (error) {
    const name = error?.name;
    const code = error?.cause?.code ?? error?.code;
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: name === "TimeoutError" || name === "AbortError" ? "timeout" : (code ?? name ?? "unreachable"),
    };
  }
}

function isEchoLogicStatus(body) {
  return body !== null && typeof body === "object" && typeof body.model === "string" && body.budget !== null && typeof body.budget === "object";
}

/** Reads a single variable from local env files. The value is only used for presence checks. */
function envFileValue(name) {
  for (const file of [".env.local", ".env.development.local", ".env"]) {
    const candidate = path.join(ROOT, file);
    if (!existsSync(candidate)) continue;
    let text;
    try {
      text = readFileSync(candidate, "utf8");
    } catch {
      continue;
    }
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === "" || line.startsWith("#")) continue;
      const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (match === null || match[1] !== name) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (value !== "") return value;
    }
  }
  return undefined;
}

function geminiKeyConfigured() {
  const fromProcess = process.env["GEMINI_API_KEY"];
  if (typeof fromProcess === "string" && fromProcess.trim() !== "") return true;
  return envFileValue("GEMINI_API_KEY") !== undefined;
}

function generationBudgetLimit() {
  const raw = process.env["GEMINI_MAX_GENERATION_REQUESTS"] ?? envFileValue("GEMINI_MAX_GENERATION_REQUESTS");
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_GENERATION_BUDGET;
}

/** Mirrors the server-side counter: every extract/repair record counts as one generation request. */
function persistedGenerationCount() {
  if (!existsSync(USAGE_LOG)) return 0;
  try {
    let count = 0;
    for (const line of readFileSync(USAGE_LOG, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      try {
        const entry = JSON.parse(line);
        if (entry.purpose === "extract" || entry.purpose === "repair") count += 1;
      } catch {
        // Malformed historical records are ignored, exactly like the server does.
      }
    }
    return count;
  } catch {
    return 0;
  }
}

function readBudgetReservationCount() {
  if (!existsSync(BUDGET_STATE)) return { present: false, used: 0, error: null };
  try {
    const parsed = JSON.parse(readFileSync(BUDGET_STATE, "utf8"));
    const baselineUsed = parsed?.baselineUsed;
    const reserved = parsed?.reserved;
    if (parsed?.schemaVersion !== 1 || !Number.isInteger(baselineUsed) || baselineUsed < 0 || !Number.isInteger(reserved) || reserved < 0) {
      return { present: true, used: 0, error: "invalid state" };
    }
    return { present: true, used: baselineUsed + reserved, error: null };
  } catch {
    return { present: true, used: 0, error: "unreadable state" };
  }
}

function offlineBudget() {
  const limit = generationBudgetLimit();
  const ledgerUsed = persistedGenerationCount();
  const state = readBudgetReservationCount();
  const used = state.error === null ? Math.max(state.present ? state.used : 0, ledgerUsed) : limit;
  return { limit, used, remaining: Math.max(limit - used, 0), stateError: state.error };
}

function formatBudget(budget) {
  const suffix = budget.stateError ? ` — budget state ${budget.stateError}; failing closed` : "";
  return `${budget.remaining} of ${budget.limit} generation requests remaining (${budget.used} used)${suffix}`;
}

function appendFileTail(file, lines = 12) {
  try {
    const content = readFileSync(file, "utf8").trimEnd();
    if (content === "") return "";
    return content.split(/\r?\n/).slice(-lines).join("\n");
  } catch {
    return "";
  }
}

function ensureLogsReady() {
  ensureDir(LOG_DIR);
  for (const file of [STARTUP_LOG, ERROR_LOG]) rotateLog(file);
}

async function ensureDependencies() {
  if (existsSync(NEXT_BIN)) return true;
  info("node_modules is missing - installing dependencies with npm ci (this can take a minute)...");
  const fd = openSync(BUILD_LOG, "a");
  try {
    const result = spawnSync("npm.cmd", ["ci", "--no-audit", "--no-fund"], {
      cwd: ROOT,
      stdio: ["ignore", fd, fd],
      windowsHide: true,
      timeout: 600_000,
    });
    if (result.status !== 0) {
      fail(`npm ci failed (exit ${result.status}). See ${BUILD_LOG}`);
      return false;
    }
  } finally {
    closeSync(fd);
  }
  return existsSync(NEXT_BIN);
}

async function ensureBuild(forceBuild) {
  if (existsSync(BUILD_ID) && !forceBuild) {
    info("Using the existing production build (.next/BUILD_ID).");
    return true;
  }
  info("Building the EchoLogic production bundle (next build). This can take a minute...");
  appendLog(BUILD_LOG, `\n===== build started ${stamp()} =====`);
  const fd = openSync(BUILD_LOG, "a");
  try {
    const result = spawnSync(process.execPath, [NEXT_BIN, "build", "--webpack"], {
      cwd: ROOT,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: ["ignore", fd, fd],
      windowsHide: true,
      timeout: 600_000,
    });
    if (result.status !== 0) {
      fail(`next build failed (exit ${result.status}). Last lines of ${BUILD_LOG}:`);
      for (const line of appendFileTail(BUILD_LOG, 15).split("\n")) console.error(`    ${line}`);
      return false;
    }
  } finally {
    closeSync(fd);
  }
  if (!existsSync(BUILD_ID)) {
    fail("Build finished but .next/BUILD_ID is missing. Build output: " + BUILD_LOG);
    return false;
  }
  return true;
}

function openBrowser(targetUrl) {
  if (flag("no-browser") || process.env["ECHOLOGIC_NO_BROWSER"] === "1") {
    info("Browser launch skipped (--no-browser).");
    return;
  }
  try {
    const child = spawn("cmd.exe", ["/d", "/c", "start", "", targetUrl], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    info(`Opened ${targetUrl} in the default browser.`);
  } catch (error) {
    warn(`Could not open the browser automatically (${error?.message ?? "unknown error"}). Open ${targetUrl} manually.`);
  }
}

async function waitForProcessRecord(pid, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(300);
    const proc = queryProcess(pid);
    if (proc.alive === true && proc.queryFailed !== true) return proc;
    if (proc.alive !== true) return null;
  }
  return null;
}

function killTree(pid) {
  const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 20_000,
  });
  return result.status === 0;
}

async function startCommand() {
  ensureLogsReady();
  const state = readState();
  const ownership = checkOwnership(state);
  if (ownership.status === "owned") {
    const probe = await probeStatus();
    if (probe.ok && isEchoLogicStatus(probe.body)) {
      info(`EchoLogic is already running on port ${port} (PID ${state.pid}) at ${url}. Not starting a second instance.`);
      openBrowser(url);
      return 0;
    }
    warn(
      `EchoLogic is already running on port ${port} (PID ${state.pid}) but its health endpoint is not responding (${probe.error ?? `HTTP ${probe.httpStatus}`}). Not starting a second instance.`,
    );
    return 0;
  }
  if (ownership.status === "stale") {
    warn(`Removing stale state file for port ${port}: ${ownership.reason}.`);
    removeState();
  }

  if (!(await isPortFree(port))) {
    const owner = queryPortOwner(port);
    fail(
      `Port ${port} is already in use by ${describeOwner(owner)}. It is not the EchoLogic server recorded by these scripts, so nothing was stopped or started. Free the port or choose another with --port / ECHOLOGIC_PORT.`,
    );
    return 1;
  }

  if (!(await ensureDependencies())) return 1;
  if (!(await ensureBuild(flag("build")))) return 1;

  ensureDir(LOG_DIR);
  appendLog(SERVER_OUT_LOG, `\n===== EchoLogic server start requested ${stamp()} =====`);
  const outFd = openSync(SERVER_OUT_LOG, "a");
  const errFd = openSync(SERVER_ERR_LOG, "a");
  let child;
  try {
    child = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(port), "-H", host], {
      cwd: ROOT,
      env: { ...process.env, NODE_ENV: "production" },
      detached: true,
      stdio: ["ignore", outFd, errFd],
      windowsHide: true,
    });
    child.unref();
  } catch (error) {
    closeSync(outFd);
    closeSync(errFd);
    fail(`Could not launch the EchoLogic server: ${error?.message ?? "unknown error"}`);
    return 1;
  }
  closeSync(outFd);
  closeSync(errFd);

  const pid = child.pid;
  if (!Number.isInteger(pid)) {
    fail("Could not determine the server process id.");
    return 1;
  }
  const proc = await waitForProcessRecord(pid);
  if (proc === null) {
    fail(
      `The EchoLogic server (PID ${pid}) exited before it finished starting. Server error log (${SERVER_ERR_LOG}):\n${appendFileTail(SERVER_ERR_LOG)}`,
    );
    return 1;
  }
  writeState({
    pid,
    port,
    host,
    rootDir: ROOT,
    processStartTime: proc.startTime,
    commandLine: proc.commandLine,
    startedAt: stamp(),
    url,
    stateFile: STATE_FILE,
    serverLog: SERVER_OUT_LOG,
    errorLog: SERVER_ERR_LOG,
  });

  const startedAt = Date.now();
  const deadline = startedAt + READY_TIMEOUT_MS;
  let lastProbe = { ok: false, error: "not probed" };
  while (Date.now() < deadline) {
    await sleep(400);
    lastProbe = await probeStatus();
    if (lastProbe.ok && isEchoLogicStatus(lastProbe.body)) {
      info(`EchoLogic is ready on ${url} (PID ${pid}) after ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`);
      info(`Startup log: ${STARTUP_LOG}`);
      info(`Server log : ${SERVER_OUT_LOG}`);
      openBrowser(url);
      return 0;
    }
    if (!isProcessAlive(pid)) {
      removeState();
      fail(
        `The EchoLogic server (PID ${pid}) exited before becoming ready. Server error log (${SERVER_ERR_LOG}):\n${appendFileTail(SERVER_ERR_LOG)}`,
      );
      return 1;
    }
  }

  fail(
    `The EchoLogic server (PID ${pid}) did not answer ${statusUrl} within ${Math.round(READY_TIMEOUT_MS / 1000)}s (${lastProbe.error ?? `HTTP ${lastProbe.httpStatus}`}). Stopping the unresponsive instance.`,
  );
  killTree(pid);
  removeState();
  return 1;
}

async function stopCommand() {
  ensureLogsReady();
  const state = readState();
  if (state === null) {
    if (await isPortFree(port)) {
      info(`EchoLogic is not running on port ${port}.`);
      return 0;
    }
    const owner = queryPortOwner(port);
    fail(
      `Port ${port} is held by ${describeOwner(owner)}, which was not started by these scripts. Refusing to stop an unverified process.`,
    );
    return 1;
  }
  const ownership = checkOwnership(state);
  if (ownership.status !== "owned") {
    const reason = ownership.status === "none" ? "state file disappeared" : ownership.reason;
    warn(`Ignoring stale state file for port ${port}: ${reason}. No process was stopped.`);
    removeState();
    if (!(await isPortFree(port))) {
      const owner = queryPortOwner(port);
      warn(`Port ${port} is still held by ${describeOwner(owner)}, which is not owned by these scripts.`);
    }
    return 0;
  }

  const pid = state.pid;
  info(`Stopping EchoLogic on port ${port} (PID ${pid})...`);
  const killed = killTree(pid);
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(300);
    if (!isProcessAlive(pid) && (await isPortFree(port))) {
      removeState();
      info(`EchoLogic stopped. Port ${port} released and PID ${pid} exited.`);
      return 0;
    }
  }
  if (!isProcessAlive(pid)) {
    removeState();
    warn(`Process ${pid} exited, but port ${port} is still reported as busy.`);
    return 0;
  }
  fail(`EchoLogic (PID ${pid}) did not stop${killed ? "" : " (taskkill failed)"}. State kept at ${STATE_FILE}.`);
  return 1;
}

async function restartCommand() {
  const stopCode = await stopCommand();
  if (stopCode !== 0) return stopCode;
  return startCommand();
}

async function statusCommand() {
  const lines = [];
  lines.push("EchoLogic lifecycle status");
  lines.push(`  Worktree        : ${ROOT}`);
  const state = readState();
  const ownership = checkOwnership(state);
  const running = ownership.status === "owned";
  const portFree = await isPortFree(port);

  if (running) {
    const probe = await probeStatus();
    const healthy = probe.ok && isEchoLogicStatus(probe.body);
    const startedAt = new Date(state.startedAt ?? state.processStartTime ?? "");
    lines.push("  Runtime         : RUNNING (managed by these scripts)");
    lines.push(`  URL             : ${url}`);
    lines.push(`  Port            : ${port} (loopback ${host})`);
    lines.push(`  PID             : ${state.pid}`);
    lines.push(`  Started         : ${state.startedAt ?? "unknown"}${Number.isFinite(startedAt.getTime()) ? ` (up ${formatUptime(Date.now() - startedAt.getTime())})` : ""}`);
    lines.push(`  State file      : ${STATE_FILE}`);
    if (healthy) {
      lines.push(`  Health          : OK - GET /api/status answered ${probe.httpStatus} in ${probe.latencyMs} ms`);
      lines.push(`  Model / prompt  : ${probe.body.model} / ${probe.body.promptVersion ?? "unknown"}`);
      lines.push(
        `  Gemini API key  : ${probe.body.geminiKeyConfigured === true ? "CONFIGURED (value hidden)" : "NOT CONFIGURED (extraction disabled; offline features working)"}`,
      );
      const budget = probe.body.budget;
      lines.push(
        `  Generation budget: ${formatBudget({
          limit: Number(budget.limit ?? 0),
          used: Number(budget.used ?? 0),
          remaining: Number(budget.remaining ?? 0),
        })}`,
      );
    } else {
      lines.push(`  Health          : UNHEALTHY - ${probe.error ?? `GET /api/status returned HTTP ${probe.httpStatus}`}`);
      lines.push(`  Gemini API key  : ${geminiKeyConfigured() ? "CONFIGURED (value hidden)" : "NOT CONFIGURED"}`);
      lines.push(`  Generation budget: ${formatBudget(offlineBudget())} (from persisted usage records)`);
    }
    lines.push(`  Logs            : ${STARTUP_LOG}`);
    lines.push(`                    ${SERVER_OUT_LOG}`);
    lines.push(`                    ${SERVER_ERR_LOG}`);
    console.log(lines.join("\n"));
    return healthy ? 0 : 1;
  }

  const budget = offlineBudget();
  lines.push("  Runtime         : STOPPED");
  lines.push(`  Port            : ${port} (loopback ${host})`);
  if (ownership.status === "stale") {
    lines.push(`  State file      : ${STATE_FILE} (STALE - ${ownership.reason}; next start or stop clears it)`);
  } else if (state !== null) {
    lines.push(`  State file      : ${STATE_FILE} (present but not a running EchoLogic server)`);
  } else {
    lines.push(`  State file      : none (${STATE_FILE})`);
  }
  if (!portFree) {
    const owner = queryPortOwner(port);
    lines.push(`  Port owner      : ${describeOwner(owner)} - not managed by these scripts, will not be stopped`);
  }
  lines.push("  Health          : n/a (no managed server is running)");
  lines.push(`  Gemini API key  : ${geminiKeyConfigured() ? "CONFIGURED (value hidden)" : "NOT CONFIGURED (extraction disabled; offline features working)"}`);
  lines.push(`  Generation budget: ${formatBudget(budget)} (from persisted usage records)`);
  lines.push(`  Logs            : ${STARTUP_LOG}`);
  lines.push(`                    ${ERROR_LOG}`);
  console.log(lines.join("\n"));
  return 1;
}

function formatUptime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

async function main() {
  if (process.platform !== "win32") {
    fail("EL-OPS-01 lifecycle controls are Windows-only (start.bat, stop.bat, restart.bat, status.bat).");
    return 2;
  }
  if (command === "start" || command === "restart") {
    if (!acquireLock()) {
      fail(`Another EchoLogic lifecycle command is already running for port ${port} (lock: ${LOCK_FILE}).`);
      return 1;
    }
    try {
      return command === "start" ? await startCommand() : await restartCommand();
    } finally {
      releaseLock();
    }
  }
  if (command === "stop") {
    if (!acquireLock()) {
      fail(`Another EchoLogic lifecycle command is already running for port ${port} (lock: ${LOCK_FILE}).`);
      return 1;
    }
    try {
      return await stopCommand();
    } finally {
      releaseLock();
    }
  }
  if (command === "status") {
    return await statusCommand();
  }
  fail(`Unknown command "${command}". Use start, stop, restart or status.`);
  return 2;
}

process.exitCode = await main();
