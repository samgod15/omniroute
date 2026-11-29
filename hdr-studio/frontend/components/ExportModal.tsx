"use client";

import { useEffect, useState } from "react";
import { CircleCheck, Circle, LoaderCircle, X } from "lucide-react";
import { downloadOneUrl, type ExportOpts, type Group } from "@/lib/api";
import { storeZip } from "@/lib/zip";
import { ICON } from "@/lib/icons";

type RowState = "waiting" | "rendering" | "done" | "error";
type Row = { id: string; name: string; state: RowState };

const FORMATS: { value: ExportOpts["format"]; label: string }[] = [
  { value: "jpeg", label: "JPEG" },
  { value: "tiff", label: "16-bit TIFF" },
  { value: "png", label: "16-bit PNG" },
];
const SIZES: { value: ExportOpts["size"]; label: string }[] = [
  { value: "original", label: "Original" },
  { value: "4000", label: "4000 px long edge" },
  { value: "2048", label: "2048 px long edge" },
];

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Renders each set on its own request, so the progress bar moves per image. */
export default function ExportModal({
  sid,
  groups,
  current,
  onClose,
}: {
  sid: string;
  groups: Group[];
  current: Group | null;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<ExportOpts["format"]>("jpeg");
  const [quality, setQuality] = useState(95);
  const [size, setSize] = useState<ExportOpts["size"]>("original");
  const [prefix, setPrefix] = useState("");
  const [suffix, setSuffix] = useState("");
  const [scope, setScope] = useState<"one" | "all">(current ? "one" : "all");
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !running && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, running]);

  const targets = scope === "one" && current ? [current] : groups;
  const opts: ExportOpts = { format, quality, size, prefix, suffix };

  const setRow = (id: string, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const start = async () => {
    setRunning(true);
    setError(null);
    setRows(targets.map((g, i) => ({ id: g.id, name: g.filenames[0] ?? `Set ${i + 1}`, state: "waiting" })));
    const files: { name: string; data: Uint8Array }[] = [];
    const used = new Set<string>();
    try {
      for (const g of targets) {
        setRow(g.id, { state: "rendering" });
        const res = await fetch(downloadOneUrl(sid, g.id, opts));
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.detail ?? `${res.status} ${res.statusText}`);
        }
        const cd = res.headers.get("content-disposition") ?? "";
        const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? `${g.id}.${format}`;
        const blob = await res.blob();
        if (targets.length === 1) {
          saveBlob(blob, name);
        } else {
          // the server names files per set; keep names unique inside the zip
          const unique = used.has(name) ? `${name.replace(/(\.[^.]+)$/, `_${g.id.slice(0, 6)}$1`)}` : name;
          used.add(unique);
          files.push({ name: unique, data: new Uint8Array(await blob.arrayBuffer()) });
        }
        setRow(g.id, { state: "done" });
      }
      if (targets.length > 1) saveBlob(storeZip(files), `hdr-studio-${format}.zip`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const finished = rows.filter((r) => r.state === "done").length;
  const pct = rows.length ? Math.round((finished / rows.length) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="w-full max-w-lg rounded-2xl border border-white/[0.08] bg-[#141417] p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 id="export-title" className="text-base font-semibold">Export</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            aria-label="Close export"
            title="Close (Esc)"
            className="rounded-md p-1 text-muted hover:text-foreground disabled:opacity-40"
          >
            <X size={16} {...ICON} />
          </button>
        </div>

        <div className="space-y-5 text-sm">
          <fieldset className="space-y-2">
            <legend className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Scope</legend>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!current || running}
                onClick={() => setScope("one")}
                className={`rounded-lg border px-3 py-2 text-left disabled:opacity-40 ${scope === "one" ? "border-accent bg-accent/10" : "border-white/[0.08]"}`}
              >
                Current image
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => setScope("all")}
                className={`rounded-lg border px-3 py-2 text-left disabled:opacity-40 ${scope === "all" ? "border-accent bg-accent/10" : "border-white/[0.08]"}`}
              >
                All {groups.length} images (.zip)
              </button>
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Format</legend>
            <div className="grid grid-cols-3 gap-2">
              {FORMATS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  disabled={running}
                  onClick={() => setFormat(f.value)}
                  className={`rounded-lg border px-3 py-2 disabled:opacity-40 ${format === f.value ? "border-accent bg-accent/10" : "border-white/[0.08]"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {format === "jpeg" && (
              <label className="flex items-center gap-3 pt-2 text-xs">
                <span className="w-20 text-muted">Quality</span>
                <input
                  type="range"
                  min={50}
                  max={100}
                  value={quality}
                  disabled={running}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  onDoubleClick={() => setQuality(95)}
                  className="flex-1"
                />
                <span className="w-8 text-right font-mono tabular-nums">{quality}</span>
              </label>
            )}
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Resize</span>
              <select
                value={size}
                disabled={running}
                onChange={(e) => setSize(e.target.value as ExportOpts["size"])}
                className="w-full rounded-lg border border-white/[0.08] bg-black/30 px-2 py-2 outline-none focus:border-accent"
              >
                {SIZES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </label>
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">Filename</span>
              <div className="flex gap-1.5">
                <input
                  value={prefix}
                  disabled={running}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="prefix"
                  maxLength={40}
                  className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/30 px-2 py-2 outline-none focus:border-accent"
                />
                <input
                  value={suffix}
                  disabled={running}
                  onChange={(e) => setSuffix(e.target.value)}
                  placeholder="suffix"
                  maxLength={40}
                  className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/30 px-2 py-2 outline-none focus:border-accent"
                />
              </div>
            </div>
          </div>

          {rows.length > 0 && (
            <div className="space-y-2" aria-live="polite">
              <div className="flex justify-between text-xs text-muted">
                <span>{finished} of {rows.length} rendered</span>
                <span className="font-mono tabular-nums">{pct}%</span>
              </div>
              <ul className="max-h-36 space-y-1.5 overflow-y-auto">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 text-xs">
                    {r.state === "done" && <CircleCheck size={13} {...ICON} className="text-accent" />}
                    {r.state === "rendering" && <LoaderCircle size={13} {...ICON} className="animate-spin" />}
                    {r.state === "waiting" && <Circle size={13} {...ICON} className="text-muted" />}
                    <span className="min-w-0 flex-1 truncate font-mono">{r.name}</span>
                    <span className="h-1 w-24 overflow-hidden rounded-full bg-white/[0.08]">
                      <span
                        className="block h-full bg-accent transition-[width] duration-300"
                        style={{ width: r.state === "done" ? "100%" : r.state === "rendering" ? "60%" : "0%" }}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="rounded-lg border border-white/[0.08] px-4 py-2 text-sm text-muted hover:text-foreground disabled:opacity-40"
          >
            Close
          </button>
          <button
            type="button"
            onClick={start}
            disabled={running || targets.length === 0}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-black hover:brightness-110 disabled:opacity-40"
          >
            {running ? "Rendering…" : targets.length > 1 ? `Export ${targets.length} as ZIP` : "Export"}
          </button>
        </div>
      </div>
    </div>
  );
}
