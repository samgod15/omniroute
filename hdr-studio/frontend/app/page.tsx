"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Aperture,
  Columns2,
  Download,
  Pause,
  PanelBottom,
  PanelRight,
  Plus,
  Sparkles,
  Square,
  SquareSplitHorizontal,
  Trash2,
  Undo2,
} from "lucide-react";
import AmbientBackground from "@/components/AmbientBackground";
import Dropzone, { acceptedFiles } from "@/components/Dropzone";
import ExportModal from "@/components/ExportModal";
import Filmstrip from "@/components/Filmstrip";
import GroupEditor from "@/components/GroupEditor";
import Inspector from "@/components/Inspector";
import Viewer, { type ViewerHandle, type ViewMode } from "@/components/Viewer";
import { analyze, type Analysis } from "@/lib/analyze";
import {
  DEFAULT_FUSION,
  DEFAULT_PARAMS,
  adjustAll,
  adjustGroup,
  autoGroup,
  deleteSession,
  frameUrl,
  getGroups,
  getStatus,
  imageUrl,
  putGroups,
  remerge,
  startProcess,
  uploadFiles,
  type Fusion,
  type Group,
  type Params,
  type Session,
} from "@/lib/api";
import { ICON } from "@/lib/icons";
import { loadPresets, savePresets, type Preset } from "@/lib/presets";

const LIVE_KEY = "hdr-studio:live-bg";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Toast = { message: string; undo?: () => void } | null;

export default function Studio() {
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState<{ sent: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // starting look while reviewing; the selected set's sliders once it is merged
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [selected, setSelected] = useState<string | null>(null);
  const [fusion, setFusion] = useState<Fusion>(DEFAULT_FUSION);
  const [framePick, setFramePick] = useState<number | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [zoom, setZoom] = useState<{ pct: number; fit: boolean }>({ pct: 100, fit: true });
  const [peek, setPeek] = useState(false);
  const [analysisOn, setAnalysisOn] = useState(false);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [filmOpen, setFilmOpen] = useState(true);
  const [liveBg, setLiveBg] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [toast, setToast] = useState<Toast>(null);
  const [dragging, setDragging] = useState(false);

  const viewer = useRef<ViewerHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const adjustTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const adjustSeq = useRef(0);

  const processing = session?.state === "processing";
  const reviewing = session?.state === "idle";
  const doneGroups = session?.groups.filter((g) => g.state === "done") ?? [];
  const active = doneGroups.find((g) => g.id === selected) ?? null;

  // one-time client state: nothing here may run during server rendering
  useEffect(() => {
    setPresets(loadPresets());
    const stored = localStorage.getItem(LIVE_KEY);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setLiveBg(stored ? stored === "1" : !reduce);
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  // poll while the job runs; the API has no push channel by design
  useEffect(() => {
    if (!session || session.state !== "processing") return;
    const id = setInterval(async () => {
      try {
        const s = await getStatus(session.job_id);
        setSession((prev) => (prev ? { ...prev, state: s.state, groups: s.groups } : prev));
      } catch {
        // a dropped poll is not fatal; the next tick retries
      }
    }, 900);
    return () => clearInterval(id);
  }, [session?.job_id, session?.state]);

  const select = (g: Group) => {
    setSelected(g.id);
    setParams(g.params ?? session?.params ?? DEFAULT_PARAMS);
    setFusion(g.fusion ?? DEFAULT_FUSION);
    setFramePick(null);
  };

  // when the first set finishes, show it without waiting for a click
  useEffect(() => {
    if (!active && doneGroups.length) select(doneGroups[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneGroups.length, active?.id]);

  const onFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      if (processing) {
        setToast({ message: "Wait for the merge to finish before adding files" });
        return;
      }
      run(async () => {
        setUploaded({ sent: 0, total: files.length });
        const s = await uploadFiles(files, session?.session_id ?? null, (sent, total) =>
          setUploaded({ sent, total }),
        );
        setSession(s);
        setUploaded(null);
      });
    },
    [processing, session?.session_id, run],
  );

  // drop files anywhere on the window
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer) onFilesRef.current(acceptedFiles(e.dataTransfer.files));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  /** Live slider edits: the starting look while reviewing, else the selected set. */
  const applyParams = (next: Params) => {
    setParams(next);
    if (!session || !active) return;
    const sid = session.session_id;
    const gid = active.id;
    if (adjustTimer.current) clearTimeout(adjustTimer.current);
    adjustTimer.current = setTimeout(async () => {
      const mine = ++adjustSeq.current;
      try {
        const g = await adjustGroup(sid, gid, next);
        // only the newest request may land, so a slow reply cannot undo a newer one
        if (mine === adjustSeq.current) {
          setSession((prev) =>
            prev ? { ...prev, groups: prev.groups.map((x) => (x.id === g.id ? g : x)) } : prev,
          );
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 150);
  };

  const onProcess = () =>
    run(async () => {
      if (!session) return;
      await startProcess(session.session_id, params);
      setSession({ ...session, state: "processing" });
    });

  const syncAll = () =>
    run(async () => {
      if (!session || !doneGroups.length) return;
      const sid = session.session_id;
      const previous = doneGroups.map((g) => ({ id: g.id, params: g.params ?? session.params }));
      setSession(await adjustAll(sid, params));
      setToast({
        message: `Applied to ${doneGroups.length} ${doneGroups.length === 1 ? "set" : "sets"}`,
        undo: () =>
          run(async () => {
            for (const p of previous) await adjustGroup(sid, p.id, p.params);
            const fresh = await getGroups(sid);
            setSession(fresh);
            const back = previous.find((p) => p.id === active?.id);
            if (back) setParams(back.params);
            setToast(null);
          }),
      });
    });

  const remergeActive = () =>
    run(async () => {
      if (!session || !active) return;
      const g = await remerge(session.session_id, active.id, fusion);
      setSession((prev) =>
        prev ? { ...prev, groups: prev.groups.map((x) => (x.id === g.id ? g : x)) } : prev,
      );
      setFusion(g.fusion ?? fusion);
    });

  const reset = () =>
    run(async () => {
      if (session) await deleteSession(session.session_id);
      setSession(null);
      setSelected(null);
      setParams(DEFAULT_PARAMS);
      setFusion(DEFAULT_FUSION);
      setUploaded(null);
      setExportOpen(false);
    });

  // presets
  const savePreset = (name: string) => {
    const next = [...presets.filter((p) => p.name !== name), { name, params }];
    setPresets(next);
    savePresets(next);
  };
  const deletePreset = (name: string) => {
    const next = presets.filter((p) => p.name !== name);
    setPresets(next);
    savePresets(next);
  };

  const toggleLive = () => {
    const next = !liveBg;
    setLiveBg(next);
    localStorage.setItem(LIVE_KEY, next ? "1" : "0");
  };

  // toast clears itself
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(id);
  }, [toast]);

  // histogram is always live; the clipping overlay (H) is built from the same pass
  const afterSrc = session && active ? imageUrl(session.session_id, active, "after") : null;
  useEffect(() => {
    if (!afterSrc) {
      setAnalysis(null);
      return;
    }
    let alive = true;
    analyze(afterSrc)
      .then((a) => alive && setAnalysis(a))
      .catch(() => alive && setAnalysis(null));
    return () => {
      alive = false;
    };
  }, [afterSrc]);

  // keyboard shortcuts
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  onKeyRef.current = (e: KeyboardEvent) => {
    const t = e.target;
    const typing =
      t instanceof HTMLElement &&
      (t.isContentEditable ||
        (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) &&
          !["range", "checkbox"].includes((t as HTMLInputElement).type)));
    const slider = t instanceof HTMLElement && (t.matches("input[type=range]") || t.getAttribute("role") === "slider");
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === "e") {
      e.preventDefault();
      if (session && !processing && doneGroups.length) setExportOpen(true);
      return;
    }
    if (typing || mod || e.altKey) return;

    if (e.key === "\\" || (e.key === " " && !slider)) {
      e.preventDefault();
      if (!e.repeat) setPeek(true);
      if (t instanceof HTMLButtonElement) t.blur(); // stop Space from also pressing the button
      return;
    }
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !slider) {
      if (!active || !doneGroups.length) return;
      e.preventDefault();
      const i = doneGroups.findIndex((g) => g.id === active.id);
      const j = clamp(i + (e.key === "ArrowRight" ? 1 : -1), 0, doneGroups.length - 1);
      if (j !== i) select(doneGroups[j]);
      return;
    }
    const k = e.key.toLowerCase();
    if (k === "z") viewer.current?.toggleFit();
    if (k === "h") setAnalysisOn((v) => !v);
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => onKeyRef.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.key === "\\" || e.key === " ") setPeek(false);
    };
    const blur = () => setPeek(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // BEFORE source: the middle frame (the aligned reference) unless one is picked
  const mid = active ? Math.floor(active.file_ids.length / 2) : 0;
  const pick = framePick ?? mid;
  const beforeSrc =
    session && active
      ? pick === mid
        ? imageUrl(session.session_id, active, "before")
        : frameUrl(session.session_id, active, pick)
      : null;
  const frameLabel = (i: number) => {
    if (!session || !active) return "";
    const f = session.files.find((x) => x.id === active.file_ids[i]);
    const bias = f?.exposure_bias;
    const ev = bias == null ? `frame ${i + 1}` : `${bias > 0 ? "+" : ""}${bias.toFixed(1)} EV`;
    return `${ev}${i === mid ? " (reference)" : ""}`;
  };

  const exportEnabled = !!session && !processing && doneGroups.length > 0;
  const hasSession = !!session;

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden text-foreground">
      <AmbientBackground paused={!liveBg} />

      {/* top bar */}
      <header className="relative z-20 flex flex-wrap items-center gap-2 border-b border-white/[0.08] bg-[#141417]/70 px-3 py-2 backdrop-blur-xl">
        <div className="flex items-center gap-2 pr-2">
          <Aperture size={18} {...ICON} className="text-accent" />
          <span className="text-sm font-semibold tracking-tight">HDR Studio</span>
        </div>

        <Tool label="Add photos" onClick={() => fileInput.current?.click()} disabled={busy || processing}>
          <Plus size={16} {...ICON} />
          <span className="text-xs">Add photos</span>
        </Tool>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".arw,.dng,.cr2,.cr3,.nef,.raf,.orf,.rw2,.jpg,.jpeg,.png,.tif,.tiff"
          className="sr-only"
          onChange={(e) => {
            onFiles(acceptedFiles(e.target.files ?? []));
            e.target.value = "";
          }}
        />

        {hasSession && !reviewing && (
          <>
            <Segment>
              <Tool label="Split slider" active={viewMode === "split"} onClick={() => setViewMode("split")}>
                <SquareSplitHorizontal size={16} {...ICON} />
              </Tool>
              <Tool label="Single" active={viewMode === "single"} onClick={() => setViewMode("single")}>
                <Square size={16} {...ICON} />
              </Tool>
              <Tool label="Side by side" active={viewMode === "side"} onClick={() => setViewMode("side")}>
                <Columns2 size={16} {...ICON} />
              </Tool>
            </Segment>

            <Segment>
              <Tool label="Fit to screen (Z)" active={zoom.fit} onClick={() => viewer.current?.fit()}>
                <span className="text-xs">Fit</span>
              </Tool>
              <Tool label="100% (Z)" active={!zoom.fit && zoom.pct === 100} onClick={() => viewer.current?.actual()}>
                <span className="text-xs">100%</span>
              </Tool>
              <span className="px-2 font-mono text-xs tabular-nums text-muted" aria-live="polite">
                {zoom.pct}%
              </span>
            </Segment>
          </>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <Tool
            label={liveBg ? "Pause background" : "Show background"}
            active={liveBg}
            onClick={toggleLive}
          >
            {liveBg ? <Sparkles size={16} {...ICON} /> : <Pause size={16} {...ICON} />}
          </Tool>
          {hasSession && !reviewing && (
            <>
              <Tool label="Filmstrip" active={filmOpen} onClick={() => setFilmOpen((v) => !v)}>
                <PanelBottom size={16} {...ICON} />
              </Tool>
              <Tool label="Inspector" active={inspectorOpen} onClick={() => setInspectorOpen((v) => !v)}>
                <PanelRight size={16} {...ICON} />
              </Tool>
            </>
          )}
          {hasSession && (
            <Tool label="Clear session" onClick={reset} disabled={busy || processing}>
              <Trash2 size={16} {...ICON} />
            </Tool>
          )}
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            disabled={!exportEnabled}
            title="Export (Ctrl/⌘ E)"
            className="ml-1 flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-black hover:brightness-110 disabled:opacity-40"
          >
            <Download size={15} {...ICON} />
            Export
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="relative z-20 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <main className="relative z-10 flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1 p-3">
            {!hasSession && (
              <div className="flex h-full items-center justify-center">
                <div className="w-full max-w-xl">
                  <Dropzone onFiles={onFiles} busy={busy} />
                  {uploaded && (
                    <p className="mt-4 text-center text-sm text-muted" role="status">
                      Reading EXIF… {uploaded.sent} of {uploaded.total} files
                    </p>
                  )}
                </div>
              </div>
            )}

            {session && reviewing && (
              <div className="h-full space-y-5 overflow-y-auto rounded-xl bg-[#111113] p-6">
                <GroupEditor
                  session={session}
                  busy={busy}
                  onApply={(groups) =>
                    run(async () => setSession(await putGroups(session.session_id, groups)))
                  }
                  onAuto={() => run(async () => setSession(await autoGroup(session.session_id)))}
                />
                {!!session.rejected?.length && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                    Skipped {session.rejected.length} file
                    {session.rejected.length === 1 ? "" : "s"}:{" "}
                    {session.rejected.map((r) => `${r.filename} (${r.reason})`).join(", ")}
                  </div>
                )}
                <Dropzone onFiles={onFiles} busy={busy} label="Add more files" />
              </div>
            )}

            {hasSession && !reviewing && (
              <div className="relative h-full overflow-hidden rounded-xl bg-[#111113]">
                {active && session && beforeSrc && afterSrc && active.width && active.height ? (
                  <>
                    <Viewer
                      ref={viewer}
                      before={beforeSrc}
                      after={afterSrc}
                      nw={active.width}
                      nh={active.height}
                      mode={viewMode}
                      peek={peek}
                      clipUrl={analysisOn ? analysis?.clipUrl ?? null : null}
                      beforeLabel={pick === mid ? "BEFORE" : `BEFORE · ${frameLabel(pick)}`}
                      onZoom={(pct, fit) => setZoom({ pct, fit })}
                    />

                    <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2">
                      <label className="flex items-center gap-2 rounded-lg bg-black/60 px-2.5 py-1 text-xs text-white/90 backdrop-blur">
                        <span className="text-muted">Before</span>
                        <select
                          value={pick}
                          onChange={(e) => setFramePick(Number(e.target.value))}
                          className="bg-transparent outline-none"
                          aria-label="Choose the BEFORE reference frame"
                        >
                          {active.file_ids.map((_, i) => (
                            <option key={i} value={i} className="bg-[#141417]">
                              {frameLabel(i)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {busy && (
                      <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/40 text-sm text-white/90">
                        Working…
                      </div>
                    )}
                    <p className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-md bg-black/50 px-2.5 py-1 text-[11px] text-white/70 backdrop-blur">
                      Hold \ or Space to compare · Z fit / 100% · H clipping · ← → sets
                    </p>
                  </>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-muted">
                    {processing ? "Merging the first set…" : "No merged set selected."}
                  </div>
                )}
              </div>
            )}

            {uploaded && hasSession && (
              <p className="absolute bottom-4 left-4 rounded-md bg-black/60 px-2.5 py-1 text-xs text-muted" role="status">
                Reading EXIF… {uploaded.sent} of {uploaded.total}
              </p>
            )}
          </div>

          {session && !reviewing && filmOpen && (
            <div className="relative z-10 border-t border-white/[0.08] bg-[#141417]/70 backdrop-blur-xl">
              <Filmstrip session={session} selectedId={active?.id ?? null} onSelect={select} />
            </div>
          )}
        </main>

        {session && (reviewing || inspectorOpen) && (
          <aside className="relative z-10 flex w-[300px] shrink-0 flex-col border-l border-white/[0.08] bg-[#141417]/70 backdrop-blur-xl">
            {reviewing ? (
              <Inspector
                title="Starting look"
                params={params}
                onChange={setParams}
                onReset={() => setParams(DEFAULT_PARAMS)}
                disabled={busy}
                analysis={null}
                fusion={fusion}
                onFusionChange={setFusion}
                onRemerge={() => {}}
                canRemerge={false}
                presets={presets}
                onApplyPreset={(p) => setParams({ ...DEFAULT_PARAMS, ...p.params })}
                onSavePreset={savePreset}
                onDeletePreset={deletePreset}
                footer={
                  <button
                    type="button"
                    onClick={onProcess}
                    disabled={busy || !session.groups.length}
                    className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-black hover:brightness-110 disabled:opacity-40"
                  >
                    Merge {session.groups.length} {session.groups.length === 1 ? "set" : "sets"}
                  </button>
                }
              />
            ) : active ? (
              <Inspector
                title={active.filenames[0] ?? "Selected set"}
                params={params}
                onChange={applyParams}
                onReset={() => applyParams(DEFAULT_PARAMS)}
                disabled={busy || processing}
                analysis={analysis}
                fusion={fusion}
                onFusionChange={setFusion}
                onRemerge={remergeActive}
                canRemerge={!!active && !processing}
                presets={presets}
                onApplyPreset={(p) => applyParams({ ...DEFAULT_PARAMS, ...p.params })}
                onSavePreset={savePreset}
                onDeletePreset={deletePreset}
                footer={
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={syncAll}
                      disabled={busy || !doneGroups.length}
                      className="w-full rounded-lg border border-white/[0.1] px-3 py-2 text-sm hover:border-accent disabled:opacity-40"
                    >
                      Apply these settings to all {doneGroups.length} sets
                    </button>
                    <p className="text-[11px] text-muted">Changes save as you adjust. Use Undo after a sync.</p>
                  </div>
                }
              />
            ) : (
              <div className="p-4 text-sm text-muted">Select a merged set to edit it.</div>
            )}
          </aside>
        )}
      </div>

      {exportOpen && session && (
        <ExportModal
          sid={session.session_id}
          groups={doneGroups}
          current={active}
          onClose={() => setExportOpen(false)}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-white/[0.1] bg-[#1b1b1f] px-4 py-2.5 text-sm shadow-xl"
        >
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={toast.undo}
              className="flex items-center gap-1 text-accent hover:brightness-125"
            >
              <Undo2 size={14} {...ICON} /> Undo
            </button>
          )}
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-black/50 text-lg font-medium backdrop-blur-sm">
          Drop to add to the queue
        </div>
      )}
    </div>
  );
}

function Tool({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`flex h-8 items-center gap-1.5 rounded-md px-2 transition-colors disabled:opacity-40 ${
        active ? "bg-white/[0.1] text-foreground" : "text-muted hover:bg-white/[0.06] hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function Segment({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] p-0.5">{children}</div>;
}
