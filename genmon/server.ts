import { exec } from "node:child_process";
import type { ServerContext } from "@infinitary/contracts";
import { DEFAULT_CONFIG, MAX_SECONDS, MIN_SECONDS, type Config, type Reading } from "./shape";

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

function runCommand(command: string): Promise<RunResult> {
  return new Promise((resolve) => {
    exec(
      command,
      { timeout: RUN_TIMEOUT_MS, maxBuffer: 1024 * 1024, env: environment(), windowsHide: true },
      (error, stdout, stderr) => {
        const timedOut = Boolean(error && "killed" in error && error.killed && /SIGTERM|SIGKILL/.test(String(error.signal ?? "")));
        const code =
          error && "code" in error && typeof error.code === "number" ? error.code : error ? null : 0;
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), code, timedOut });
      },
    );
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
      .find(Boolean);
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
    const candidate = (input ?? {}) as { command?: unknown; seconds?: unknown };
    const next: Config = {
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
