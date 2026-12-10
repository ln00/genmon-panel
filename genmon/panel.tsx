import type { PanelProps } from "@infinitary/contracts";
import { Button, Empty, Input, MicroLabel, StatusDot } from "@infinitary/ui";
import { useEffect, useState } from "react";
import styles from "./genmon.css";
import { DEFAULT_CONFIG, type Config, type Reading } from "./shape";

const MAX_LINES = 10;

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function asConfig(value: unknown): Config | null {
  const candidate = value as Config | null;
  return candidate && typeof candidate.command === "string" && typeof candidate.seconds === "number" ? candidate : null;
}

function asReading(value: unknown): Reading | null {
  const candidate = value as Reading | null;
  return candidate && typeof candidate.output === "string" && typeof candidate.ranAtMs === "number" ? candidate : null;
}

function ageWords(ranAtMs: number, now: number): string {
  const ago = now - ranAtMs;
  if (ago < 45_000) return "just now";
  const minutes = Math.round(ago / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

export default function Panel({ store, invoke, rail }: PanelProps) {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const [reading, setReading] = useState<Reading | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [draftCommand, setDraftCommand] = useState(DEFAULT_CONFIG.command);
  const [draftSeconds, setDraftSeconds] = useState(String(DEFAULT_CONFIG.seconds));
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void Promise.all([store.get("config"), store.get("reading")]).then(([savedConfig, savedReading]) => {
        if (!live) return;
        const next = asConfig(savedConfig);
        if (next) setConfig(next);
        setReading(asReading(savedReading));
      });
    read();
    return store.subscribe(read);
  }, [store]);

  // The age of the last run moves between runs; nothing else needs a tick.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const firstLine = reading?.output.split("\n").find(Boolean) ?? "";
  useEffect(() => {
    if (!rail) return;
    if (reading?.problem) {
      rail.summarize([{ text: "Command failed", strong: true }]);
    } else if (firstLine) {
      rail.summarize([{ text: firstLine.slice(0, 32) }]);
    } else {
      rail.summarize(null);
    }
  }, [rail, firstLine, reading?.problem]);

  const openEditor = () => {
    setDraftCommand(config.command);
    setDraftSeconds(String(config.seconds));
    setNotice(null);
    setEditing(true);
  };

  const save = async () => {
    const seconds = Number(draftSeconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
      setNotice("Seconds must be a whole number from 1 to 86400.");
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const saved = asConfig(await invoke("configure", { command: draftCommand.trim(), seconds }));
      if (saved) setConfig(saved);
      setEditing(false);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the command.");
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    setNotice(null);
    try {
      await invoke("runNow", {});
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not run the command.");
    } finally {
      setRunning(false);
    }
  };

  const lines = reading?.output ? reading.output.split("\n") : [];
  const shown = lines.slice(0, MAX_LINES);
  const hiddenLines = lines.length - shown.length;
  const stale = reading !== null && now - reading.ranAtMs > Math.max(config.seconds * 2000, 120_000);

  return (
    <div className="gm">
      <style>{styles}</style>
      {config.command ? (
        reading ? (
          <>
            {shown.length > 0 ? (
              <pre className="gm-out" title={config.command}>
                {shown.join("\n")}
              </pre>
            ) : (
              <Empty>The command printed nothing</Empty>
            )}
            {hiddenLines > 0 ? <span className="gm-facts">+{hiddenLines} more lines</span> : null}
            {reading.truncated ? <span className="gm-facts">Output cut short</span> : null}
          </>
        ) : (
          <Empty>Waiting for the first run</Empty>
        )
      ) : (
        <Empty>No command set</Empty>
      )}
      {reading?.problem ? (
        <div className="gm-problem" role="status">
          <StatusDot tone="danger" />
          <span>{reading.problem}</span>
        </div>
      ) : null}
      {notice ? (
        <div className="gm-problem" role="status">
          <StatusDot tone="warn" />
          <span>{notice}</span>
        </div>
      ) : null}
      <span className="gm-facts" title={config.command || undefined}>
        {reading ? `Every ${config.seconds}s · ran ${clock.format(reading.ranAtMs)} · ${ageWords(reading.ranAtMs, now)}` : `Every ${config.seconds}s`}
        {stale ? " · overdue" : ""}
      </span>
      {config.command ? <span className="gm-cmd">{config.command}</span> : null}
      <div className="gm-actions">
        {config.command ? (
          <Button variant="ghost" size="sm" pending={running} pendingLabel="Running" onClick={() => void runNow()}>
            Run now
          </Button>
        ) : null}
        {editing ? null : (
          <Button variant="ghost" size="sm" onClick={openEditor}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        <div className="gm-edit">
          <MicroLabel>Command</MicroLabel>
          <Input
            mono
            value={draftCommand}
            placeholder="uptime"
            onChange={(event) => setDraftCommand(event.target.value)}
          />
          <MicroLabel>Seconds between runs</MicroLabel>
          <Input
            mono
            value={draftSeconds}
            placeholder="30"
            onChange={(event) => setDraftSeconds(event.target.value)}
          />
          <span className="gm-help">
            Runs in a shell on this computer. Leave the command empty to pause. Shorter than a minute is fine.
          </span>
          <div className="gm-actions">
            <Button size="sm" pending={saving} pendingLabel="Saving" onClick={() => void save()}>
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
