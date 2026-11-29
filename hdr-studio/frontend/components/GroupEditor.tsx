"use client";

import { useMemo, useState } from "react";
import { describeShot, type FileMeta, type Group, type Session } from "@/lib/api";

/**
 * Review of the detected bracket sets before any processing starts. The whole
 * grouping is sent back as one list, so merge/split/remove are just edits to
 * an array here rather than four more endpoints.
 */
export default function GroupEditor({
  session,
  busy,
  onApply,
  onAuto,
}: {
  session: Session;
  busy: boolean;
  onApply: (groups: { id?: string; file_ids: string[] }[]) => void;
  onAuto: () => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const byId = useMemo(
    () => new Map(session.files.map((f) => [f.id, f])),
    [session.files],
  );

  const groups = session.groups;
  const toggle = (fid: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      next.has(fid) ? next.delete(fid) : next.add(fid);
      return next;
    });

  const asPayload = (gs: Group[]) =>
    gs.map((g) => ({ id: g.id, file_ids: g.file_ids }));

  const mergePicked = () => {
    if (picked.size < 2) return;
    const keep = groups
      .map((g) => ({ id: g.id, file_ids: g.file_ids.filter((f) => !picked.has(f)) }))
      .filter((g) => g.file_ids.length);
    // merged set takes no id, so the server treats it as a fresh group
    onApply([...keep, { file_ids: [...picked] }]);
    setPicked(new Set());
  };

  const splitPicked = () => {
    if (!picked.size) return;
    const keep = groups
      .map((g) => ({ id: g.id, file_ids: g.file_ids.filter((f) => !picked.has(f)) }))
      .filter((g) => g.file_ids.length);
    onApply([...keep, ...[...picked].map((f) => ({ file_ids: [f] }))]);
    setPicked(new Set());
  };

  const removePicked = () => {
    if (!picked.size) return;
    const keep = groups
      .map((g) => ({ id: g.id, file_ids: g.file_ids.filter((f) => !picked.has(f)) }))
      .filter((g) => g.file_ids.length);
    onApply(keep);
    setPicked(new Set());
  };

  const splitGroup = (g: Group) => {
    const others = asPayload(groups.filter((x) => x.id !== g.id));
    onApply([...others, ...g.file_ids.map((f) => ({ file_ids: [f] }))]);
  };

  const dropGroup = (g: Group) =>
    onApply(asPayload(groups.filter((x) => x.id !== g.id)));

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {groups.length} bracket {groups.length === 1 ? "set" : "sets"} detected
          </h2>
          <p className="text-sm text-muted">
            Grouped by capture time and exposure bias. Fix anything that looks wrong
            before merging.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <button
            type="button"
            onClick={mergePicked}
            disabled={busy || picked.size < 2}
            className="rounded-lg border border-edge bg-panel-raised px-3 py-1.5 hover:border-accent disabled:opacity-40"
          >
            Merge {picked.size || ""} into one set
          </button>
          <button
            type="button"
            onClick={splitPicked}
            disabled={busy || picked.size === 0}
            className="rounded-lg border border-edge bg-panel-raised px-3 py-1.5 hover:border-accent disabled:opacity-40"
          >
            Split out
          </button>
          <button
            type="button"
            onClick={removePicked}
            disabled={busy || picked.size === 0}
            className="rounded-lg border border-edge bg-panel-raised px-3 py-1.5 text-red-300 hover:border-red-400 disabled:opacity-40"
          >
            Remove
          </button>
          <button
            type="button"
            onClick={onAuto}
            disabled={busy}
            className="rounded-lg border border-edge px-3 py-1.5 text-muted hover:text-foreground disabled:opacity-40"
          >
            Re-detect
          </button>
        </div>
      </header>

      <ul className="grid gap-3 lg:grid-cols-2">
        {groups.map((g, i) => (
          <li key={g.id} className="rounded-xl border border-edge bg-panel p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                Set {i + 1}
                <span className="ml-2 text-xs text-muted">
                  {g.file_ids.length} {g.file_ids.length === 1 ? "frame" : "frames"}
                  {g.file_ids.length === 1 && " (no merge, polish only)"}
                </span>
              </span>
              <span className="flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => splitGroup(g)}
                  disabled={busy || g.file_ids.length < 2}
                  className="text-muted underline hover:text-foreground disabled:opacity-40"
                >
                  split
                </button>
                <button
                  type="button"
                  onClick={() => dropGroup(g)}
                  disabled={busy}
                  className="text-red-300 underline hover:text-red-200 disabled:opacity-40"
                >
                  discard
                </button>
              </span>
            </div>

            <ul className="space-y-1">
              {g.file_ids.map((fid) => {
                const f = byId.get(fid) as FileMeta | undefined;
                if (!f) return null;
                return (
                  <li key={fid}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-panel-raised">
                      <input
                        type="checkbox"
                        checked={picked.has(fid)}
                        disabled={busy}
                        onChange={() => toggle(fid)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span className="truncate font-mono">{f.filename}</span>
                      {f.is_raw && (
                        <span className="rounded bg-panel-raised px-1 text-[10px] text-muted">
                          RAW
                        </span>
                      )}
                      <span className="ml-auto shrink-0 text-muted">{describeShot(f)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
