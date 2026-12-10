import type { PanelProps } from "@infinitary/contracts";
import { Button, Empty, IconButton, Input, MicroLabel, StatusDot } from "@infinitary/ui";
import { useEffect, useState } from "react";
import styles from "./genmon.css";
import { DEFAULT_CONFIG, type Config, type Reading } from "./shape";

const MAX_LINES = 10;
/** The manifest title the host already draws; a different one is drawn in the body. */
const HOST_TITLE = "GenMon";

function CogIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0-2 3.41l.18.15a2 2 0 0 1 1 1.73v.5a2 2 0 0 1 1 1.73l-.18.15a2 2 0 0 0-2 3.41l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0 2-3.41l-.18-.15a2 2 0 0 1-1-1.73v-.5a2 2 0 0 1 1-1.73l.18-.15a2 2 0 0 0 2-3.41l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function asConfig(value: unknown): Config | null {
  const candidate = value as Config | null;
  if (!candidate || typeof candidate.command !== "string" || typeof candidate.seconds !== "number") return null;
  return {
    title: typeof candidate.title === "string" && candidate.title.trim() ? candidate.title.trim() : DEFAULT_CONFIG.title,
    command: candidate.command,
    seconds: candidate.seconds,
  };
}

function asReading(value: unknown): Reading | null {
  const candidate = value as Reading | null;
  return candidate && typeof candidate.output === "string" && typeof candidate.ranAtMs === "number" ? candidate : null;
}

export default function Panel({ store, invoke, rail }: PanelProps) {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const [reading, setReading] = useState<Reading | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(DEFAULT_CONFIG.title);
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

  const customTitle = config.title !== HOST_TITLE;
  const firstLine = reading?.output.split("\n").find(Boolean) ?? "";
  useEffect(() => {
    if (!rail) return;
    if (reading?.problem) {
      rail.summarize([{ text: "Command failed", strong: true }]);
    } else if (firstLine) {
      rail.summarize(
        customTitle
          ? [{ line: firstLine, lead: config.title.slice(0, 32) }]
          : [{ text: firstLine.slice(0, 32) }],
      );
    } else {
      rail.summarize(null);
    }
  }, [rail, firstLine, reading?.problem, customTitle, config.title]);

  const openEditor = () => {
    setDraftTitle(config.title);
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
      const saved = asConfig(
        await invoke("configure", { title: draftTitle.trim(), command: draftCommand.trim(), seconds }),
      );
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

  if (editing) {
    return (
      <div className="gm">
        <style>{styles}</style>
        <div className="gm-edit">
          <MicroLabel>Title</MicroLabel>
          <Input
            value={draftTitle}
            placeholder="GenMon"
            onChange={(event) => setDraftTitle(event.target.value)}
          />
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
            Runs in your login shell on this computer, with your startup files and PATH. Leave the command empty to
            pause. Shorter than a minute is fine.
          </span>
          {notice ? (
            <div className="gm-problem" role="status">
              <StatusDot tone="warn" />
              <span>{notice}</span>
            </div>
          ) : null}
          <div className="gm-actions">
            <Button size="sm" pending={saving} pendingLabel="Saving" onClick={() => void save()}>
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            {config.command ? (
              <Button variant="ghost" size="sm" pending={running} pendingLabel="Running" onClick={() => void runNow()}>
                Run now
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const lines = reading?.output ? reading.output.split("\n") : [];
  const shown = lines.slice(0, MAX_LINES);
  const hiddenLines = lines.length - shown.length;

  return (
    <div className="gm">
      <style>{styles}</style>
      <div className="gm-head">
        {customTitle ? <span className="gm-title">{config.title}</span> : <span className="gm-title-gap" />}
        <IconButton label="Panel settings" size={28} tone="quiet" onClick={openEditor}>
          <CogIcon />
        </IconButton>
      </div>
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
    </div>
  );
}
