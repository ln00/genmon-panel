# GenMon panel

A [GenMon](https://docs.xfce.org/panel-plugins/xfce4-genmon-plugin)-style panel for
[Infinitary](https://infinitary.com) personal panels: it runs a shell command on a
configurable interval and shows what the command prints, right on the rail.

GenMon in Xfce is a generic monitor — any command whose standard output becomes a
small readout in the panel. This is that idea, built as an Infinitary personal
panel instead of an Xfce plugin.

## What it shows

- The command's standard output, in mono, preserving line breaks (up to 10 lines;
  longer output is cut short and says so).
- Colour escape codes are stripped, so plain-text output reads cleanly.
- If the command fails or runs too long, one quiet line says why, with the
  command's first error line when it has one.
- A footer line shows the interval, when it last ran and how long ago, and the
  command itself. While the panel is collapsed, its header shows the output's
  first line.
- **Run now** runs the command immediately. **Edit** changes the command and
  the interval.

## Refresh interval

You pick the interval in seconds, from 1 to 86400. Runs never overlap: if a
command is still running when its next turn comes, that turn is skipped. A run
that takes more than 10 seconds is stopped and reported.

That last part matters because Infinitary's own background timer stops at once
a minute, which is too slow for a monitor. This panel's server half therefore
keeps its own timer at your interval, and the once-a-minute background task
only re-arms it and fills gaps (for example after a restart).

## Examples

| Command | Interval | Shows |
| --- | --- | --- |
| `uptime` | 30s | How long the computer has been up (the default) |
| `date '+%a %H:%M'` | 30s | Day and time |
| `cat /proc/loadavg` | 10s | Load averages on Linux |
| `df -h / \| tail -1` | 300s | Disk use of the root filesystem on Linux |
| `systemctl is-active docker` | 60s | Whether a service is active |

Commands run in a shell (`/bin/sh` on Linux) on the computer running
Infinitary, with the app's own process settings removed from the environment.
Paths and tools in examples depend on your operating system.

## Install

1. Copy the `genmon` folder from this repository into your Infinitary
   personal workspace, alongside your other personal panels (each panel is one
   folder holding its `manifest.json`, `panel.tsx`, and optional `server.ts`).
2. The panel appears on the left rail as **GenMon**. No build step and no
   dependencies: it uses only the panel API (`@infinitary/ui` components in
   the panel, Node built-ins in `server.ts`).
3. Press **Edit** to set your own command and interval. Leave the command
   empty to pause it.

## Files

- `genmon/manifest.json` — panel declaration (API 2, left rail, always shown).
- `genmon/panel.tsx` — the readout, its footer, and the edit controls.
- `genmon/server.ts` — runs the command on its own timer and stores each
  reading for the panel to draw.
- `genmon/shape.ts` — the shared config and reading types, and the limits
  (interval 1–86400 seconds, 10-second run timeout, 8 KiB of kept output).
- `genmon/genmon.css` — panel styles, using the app's design tokens only.

## License

MIT — see `LICENSE`.
