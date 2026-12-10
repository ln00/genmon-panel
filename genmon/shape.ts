/** What the panel asks the server to run, and how often. */
export type Config = {
  /** The heading the panel shows above its output; the manifest title covers the default. */
  title: string;
  /** A shell command line, as in Xfce's GenMon. Empty pauses the panel. */
  command: string;
  /** Seconds between runs. The host's own background timer stops at 60 seconds, so the server keeps its own. */
  seconds: number;
};

/** What the server last ran and what came back, under the store key "reading". */
export type Reading = {
  /** Standard output with colour codes stripped, ends trimmed. */
  output: string;
  /** The command's exit code, or null when it was killed or never started. */
  code: number | null;
  /** Why the run failed, when it did: a timeout, or the command's first error line. */
  problem: string | null;
  ranAtMs: number;
  tookMs: number;
  /** The output was cut to fit. */
  truncated: boolean;
};

export const DEFAULT_CONFIG: Config = { title: "GenMon", command: "uptime", seconds: 30 };
export const MAX_TITLE_CHARS = 40;
export const MIN_SECONDS = 1;
export const MAX_SECONDS = 86_400;
