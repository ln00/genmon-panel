import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { ServerContext } from "@infinitary/contracts";
import { DEFAULT_CONFIG, MAX_SECONDS, MAX_TITLE_CHARS, MIN_SECONDS, type Config, type Reading } from "./shape";

// Xfce's GenMon, in a panel: run a shell command every so often and show what
// it printed. The host's background timer is clamped to once a minute, so
// shorter intervals are kept on this module's own timer instead; the
// once-a-minute background task only re-arms that timer and fills a gap.

const RUN_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_CHARS = 8_192;
const MAX_COMMAND_CHARS = 1_000;
const MAX_PROBLEM_CHARS = 200;
/** The host's floor for a background task; used only as a heartbeat. */
const HEARTBEAT_MS = 60_000;

let timer: ReturnType<typeof setInterval> | null = null;
let armedFor = "";
let busy = false;

function environment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    // The app's own process settings would change how programs behave.
    if (/^(ELECTRON_|INFINITARY_|CHROME_DESKTOP$|NODE_OPTIONS$)/.test(name)) continue;
    env[name] = value;
  }
  // Running with no window, the app draws on a hidden display of its own: a
  // program started here must not open there.
  if (env.XAUTHORITY?.endsWith("/display.auth")) {
    delete env.DISPLAY;
    delete env.XAUTHORITY;
  }
  env.TERM = "dumb";
  env.LANG ??= "C.UTF-8";
  return env;
}

/** Colour codes and control characters away; newlines and tabs stay. */
function clean(text: string): string {
  return text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .replace(/\r\n?/g, "\n");
}

function asConfig(value: unknown): Config | null {
  const candidate = value as Config | null;
  if (!candidate || typeof candidate !== "object") return null;
  if (typeof candidate.command !== "string") return null;
  if (typeof candidate.seconds !== "number" || !Number.isFinite(candidate.seconds)) return null;
  return {
    title:
      typeof candidate.title === "string" && candidate.title.trim()
        ? candidate.title.trim().slice(0, MAX_TITLE_CHARS)
        : DEFAULT_CONFIG.title,
    command: candidate.command.slice(0, MAX_COMMAND_CHARS),
    seconds: Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(candidate.seconds))),
  };
}

function asReading(value: unknown): Reading | null {
  const candidate = value as Reading | null;
  if (!candidate || typeof candidate !== "object") return null;
  if (typeof candidate.output !== "string" || typeof candidate.ranAtMs !== "number") return null;
  return candidate;
}

type RunResult = { stdout: string; stderr: string; code: number | null; timedOut: boolean };

const START_MARKER = "__genmon_start_4f8c2a__";
const END_MARKER = "__genmon_end_4f8c2a__";
const MAX_BUFFER_CHARS = 1024 * 1024;

/** The captain's own shell, as their terminal runs it: login and interactive, so their startup files set PATH and aliases. */
function shellExecutable(): string {
  const candidates = [process.env.SHELL, "/usr/bin/bash", "/bin/bash", "/usr/bin/zsh", "/bin/zsh", "/bin/sh"];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return "/bin/sh";
}

/** Startup files may print on the way in; the markers keep only what the command printed. */
function sliceMarked(output: string): string {
  const start = output.indexOf(START_MARKER);
  const end = output.indexOf(END_MARKER);
  if (start < 0 || end < 0 || end <= start) return output;
  const afterStart = output.indexOf("\n", start);
  if (afterStart < 0 || afterStart > end) return "";
  return output.slice(afterStart + 1, end);
}

function runCommand(command: string): Promise<RunResult> {
  const script = [
    `printf '%s\\n' '${START_MARKER}'`,
    `(${command})`,
    "__genmon_status=$?",
    `printf '%s\\n' '${END_MARKER}'`,
    "exit $__genmon_status",
  ].join("\n");
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let stdout = "";
    let stderr = "";
    const finish = (result: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(killTimer);
      resolve(result);
    };
    const child = spawn(shellExecutable(), ["-lic", script], {
      env: environment(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, RUN_TIMEOUT_MS);
    const killTimer = setTimeout(() => child.kill("SIGKILL"), RUN_TIMEOUT_MS + 2_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.length > MAX_BUFFER_CHARS) child.kill("SIGKILL");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length <= MAX_BUFFER_CHARS) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      finish({ stdout: sliceMarked(stdout), stderr: stderr || error.message, code: null, timedOut });
    });
    child.on("close", (code) => {
      finish({ stdout: sliceMarked(stdout), stderr, code: timedOut ? null : code, timedOut });
    });
  });
}

/** Runs the command once and stores what came back. Null when a run is already going, or no command is set. */
async function execute(context: ServerContext, config: Config): Promise<Reading | null> {
  if (busy || !config.command) return null;
  busy = true;
  const startedAt = Date.now();
  try {
    const result = await runCommand(config.command);
    const cleaned = clean(result.stdout).replace(/\s+$/, "");
    const truncated = cleaned.length > MAX_OUTPUT_CHARS;
    const firstErrorLine = clean(result.stderr)
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line && !/cannot set terminal process group|no job control in this shell|^logout$/i.test(line));
    const problem = result.timedOut
      ? `Did not finish in ${RUN_TIMEOUT_MS / 1000} seconds`
      : result.code !== 0
        ? (firstErrorLine?.slice(0, MAX_PROBLEM_CHARS) ?? `Exited with code ${result.code ?? "unknown"}`)
        : null;
    const reading: Reading = {
      output: truncated ? cleaned.slice(0, MAX_OUTPUT_CHARS).replace(/\s+$/, "") : cleaned,
      code: result.code,
      problem,
      ranAtMs: startedAt,
      tookMs: Date.now() - startedAt,
      truncated,
    };
    await context.db.set("reading", reading);
    return reading;
  } catch (error) {
    context.log(`could not run the command: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    busy = false;
  }
}

async function loadConfig(context: ServerContext): Promise<Config> {
  const stored = asConfig(await context.db.get("config"));
  if (stored) return stored;
  await context.db.set("config", DEFAULT_CONFIG);
  return DEFAULT_CONFIG;
}

/** Starts (or restarts) the module's own timer for this config; an unchanged config leaves it running. */
function arm(context: ServerContext, config: Config): void {
  const key = `${config.seconds}\t${config.command}`;
  if (key === armedFor && timer) return;
  if (timer) clearInterval(timer);
  timer = null;
  armedFor = key;
  if (!config.command) return;
  timer = setInterval(() => {
    void execute(context, config).catch((error) =>
      context.log(`the scheduled run failed: ${error instanceof Error ? error.message : String(error)}`),
    );
  }, config.seconds * 1000);
}

export const actions = {
  /** Saves a new command and interval, then runs it at once so the panel answers now. */
  async configure(input: unknown, context: ServerContext): Promise<Config> {
    const base = await loadConfig(context);
    const candidate = (input ?? {}) as { title?: unknown; command?: unknown; seconds?: unknown };
    const next: Config = {
      title:
        typeof candidate.title === "string"
          ? candidate.title.trim().slice(0, MAX_TITLE_CHARS) || DEFAULT_CONFIG.title
          : base.title,
      command: typeof candidate.command === "string" ? candidate.command.trim().slice(0, MAX_COMMAND_CHARS) : base.command,
      seconds:
        typeof candidate.seconds === "number" && Number.isFinite(candidate.seconds)
          ? Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(candidate.seconds)))
          : base.seconds,
    };
    await context.db.set("config", next);
    arm(context, next);
    if (next.command) await execute(context, next);
    return next;
  },

  /** Runs the saved command now, for the panel's Run now button. */
  async runNow(_input: unknown, context: ServerContext): Promise<Reading | null> {
    const config = await loadConfig(context);
    arm(context, config);
    const reading = await execute(context, config);
    if (reading) return reading;
    return asReading(await context.db.get("reading"));
  },
};

export const background = {
  /** Once a minute: keep the timer armed as the config stands, and run if nothing recent is stored. */
  heartbeat: {
    everyMs: HEARTBEAT_MS,
    runOnStart: true,
    run: async (context: ServerContext) => {
      const config = await loadConfig(context);
      arm(context, config);
      if (!config.command) return;
      const last = asReading(await context.db.get("reading"));
      if (!last || Date.now() - last.ranAtMs >= config.seconds * 1000) {
        await execute(context, config);
      }
    },
  },
};
