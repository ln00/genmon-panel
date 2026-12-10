# GenMon panel

A [GenMon](https://docs.xfce.org/panel-plugins/xfce4-genmon-plugin)-style panel for
[Infinitary](https://infinitary.com) personal panels: it runs a shell command on a
configurable interval and shows what the command prints, right on the rail.

**macOS and Linux only — not Windows.** This panel runs commands in your login shell, so it works on macOS and Linux and is not supported on Windows. Built for [Infinitary](https://getinfinitary.com) personal panels.

GenMon in Xfce is a generic monitor — any command whose standard output becomes a
small readout in the panel. This is that idea, built as an Infinitary personal
panel instead of an Xfce plugin.

## What it shows

- The command's standard output, in mono, preserving line breaks (up to 10 lines;
  longer output is cut short and says so).
- Colour escape codes are stripped, so plain-text output reads cleanly.
- If the command fails or runs too long, one quiet line says why, with the
  command's first error line when it has one.
- While the panel is collapsed, its header shows the output's first line.
- The cog button opens settings: the panel title, the command, and the
  interval. **Run now** in settings runs the command immediately. A custom
  title is shown at the top of the panel; the default title comes from the
  manifest and is drawn by the host as usual.

## Refresh interval

You pick the interval in seconds, from 1 to 86400. Runs never overlap: if a
command is still running when its next turn comes, that turn is skipped. A run
that takes more than 10 seconds is stopped and reported.

That last part matters because Infinitary's own background timer stops at once
a minute, which is too slow for a monitor. This panel's server half therefore
keeps its own timer at your interval, and the once-a-minute background task
only re-arms it and fills gaps (for example after a restart).

Commands run in your login interactive shell (the shell in `$SHELL`, started
with its login and interactive flags), not a bare `/bin/sh`. Startup files
therefore apply: PATH additions from your profile, aliases, and shell
functions all work in the panel exactly as they do in your terminal. A marker
pair around the command keeps anything startup prints out of the readout.

## Examples

| Command | Interval | Shows |
| --- | --- | --- |
| `uptime` | 30s | How long the computer has been up (the default) |
| `date '+%a %H:%M'` | 30s | Day and time |
| `cat /proc/loadavg` | 10s | Load averages on Linux |
| `df -h / \| tail -1` | 300s | Disk use of the root filesystem on Linux |
| `systemctl is-active docker` | 60s | Whether a service is active |

Commands run in your login interactive shell on the computer running
Infinitary, with the app's own process settings removed from the environment.
Paths and tools in examples depend on your operating system.

## Install

1. Copy the `genmon` folder from this repository into your Infinitary
   personal workspace, alongside your other personal panels (each panel is one
   folder holding its `manifest.json`, `panel.tsx`, and optional `server.ts`).
2. The panel appears on the left rail as **GenMon**. No build step and no
   dependencies: it uses only the panel API (`@infinitary/ui` components in
   the panel, Node built-ins in `server.ts`).
3. Press the cog button to set your own title, command, and interval. Leave
   the command empty to pause it.

## Files

- `genmon/manifest.json` — panel declaration (API 2, left rail, always shown).
- `genmon/panel.tsx` — the readout and the cog settings view.
- `genmon/server.ts` — runs the command in your login shell on its own timer
  and stores each reading for the panel to draw.
- `genmon/shape.ts` — the shared config and reading types, and the limits
  (interval 1–86400 seconds, 10-second run timeout, 8 KiB of kept output).
- `genmon/genmon.css` — panel styles, using the app's design tokens only.

## License

MIT — see `LICENSE`.
