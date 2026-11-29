"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Adjustments from "@/components/Adjustments";
import CompareSlider from "@/components/CompareSlider";
import Dropzone from "@/components/Dropzone";
import GroupEditor from "@/components/GroupEditor";
import {
  DEFAULT_PARAMS,
  adjustAll,
  adjustGroup,
  autoGroup,
  deleteSession,
  downloadOneUrl,
  downloadZipUrl,
  getStatus,
  imageUrl,
  putGroups,
  startProcess,
  uploadFiles,
  type Group,
  type Params,
  type Session,
} from "@/lib/api";

type Format = "jpeg" | "tiff";

export default function Studio() {
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState<{ sent: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [format, setFormat] = useState<Format>("jpeg");
  const [selected, setSelected] = useState<string | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const processing = session?.state === "processing";
  const done = session?.groups.filter((g) => g.state === "done") ?? [];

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
        setSession((prev) =>
          prev ? { ...prev, state: s.state, groups: s.groups } : prev,
        );
      } catch {
        // a dropped poll is not fatal; the next tick retries
      }
    }, 900);
    return () => clearInterval(id);
  }, [session?.job_id, session?.state]);

  const onFiles = (files: File[]) =>
    run(async () => {
      setUploaded({ sent: 0, total: files.length });
      const s = await uploadFiles(files, session?.session_id ?? null, (sent, total) =>
        setUploaded({ sent, total }),
      );
      setSession(s);
      setUploaded(null);
    });

  const onProcess = () =>
    run(async () => {
      if (!session) return;
      await startProcess(session.session_id, params);
      setSession({ ...session, state: "processing" });
    });

  /** Debounced so dragging a slider doesn't fire a render per pixel. */
  const queueAdjust = (next: Params, groupId: string | null) => {
    setParams(next);
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => {
      if (!session) return;
      run(async () => {
        if (groupId) {
          const g = await adjustGroup(session.session_id, groupId, next);
          setSession((prev) =>
            prev
              ? { ...prev, groups: prev.groups.map((x) => (x.id === g.id ? g : x)) }
              : prev,
          );
        } else {
          setSession(await adjustAll(session.session_id, next));
        }
      });
    }, 300);
  };

  const reset = () =>
    run(async () => {
      if (session) await deleteSession(session.session_id);
      setSession(null);
      setSelected(null);
      setParams(DEFAULT_PARAMS);
      setUploaded(null);
    });

  const target = selected ? done.find((g) => g.id === selected) ?? null : null;

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">HDR Studio</h1>
          <p className="text-sm text-muted">
            Bracketed RAW and JPEG in, natural high-resolution images out.
          </p>
        </div>
        {session && (
          <button
            type="button"
            onClick={reset}
            disabled={busy || processing}
            className="rounded-lg border border-edge px-3 py-1.5 text-sm text-muted hover:text-foreground disabled:opacity-40"
          >
            Clear session
          </button>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="mb-6 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {!session && <Dropzone onFiles={onFiles} busy={busy} />}

      {uploaded && (
        <p className="mt-4 text-sm text-muted" role="status">
          Reading EXIF… {uploaded.sent} of {uploaded.total} files
        </p>
      )}

      {session && session.state === "idle" && (
        <div className="space-y-6">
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

          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <div className="space-y-4">
              <Dropzone onFiles={onFiles} busy={busy} label="Add more files" />
            </div>
            <Adjustments
              title="Starting look"
              params={params}
              onChange={setParams}
              onReset={() => setParams(DEFAULT_PARAMS)}
              disabled={busy}
              footer={
                <button
                  type="button"
                  onClick={onProcess}
                  disabled={busy || !session.groups.length}
                  className="w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-black hover:brightness-110 disabled:opacity-40"
                >
                  Merge {session.groups.length}{" "}
                  {session.groups.length === 1 ? "set" : "sets"}
                </button>
              }
            />
          </div>
        </div>
      )}

      {session && session.state !== "idle" && (
        <div className="space-y-6">
          <Progress groups={session.groups} />

          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <section className="space-y-4">
              {done.length === 0 && processing && (
                <p className="text-sm text-muted">Merging the first set…</p>
              )}
              <div className="grid gap-5 md:grid-cols-2">
                {done.map((g, i) => (
                  <figure
                    key={g.id}
                    className={`rounded-xl border p-3 ${
                      selected === g.id ? "border-accent" : "border-edge"
                    } bg-panel`}
                  >
                    <CompareSlider
                      before={imageUrl(session.session_id, g, "before")}
                      after={imageUrl(session.session_id, g, "after")}
                      alt={g.filenames[0] ?? `Set ${i + 1}`}
                    />
                    <figcaption className="mt-2 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-mono" title={g.filenames.join(", ")}>
                        {g.filenames[0] ?? `Set ${i + 1}`}
                      </span>
                      <span className="shrink-0 text-muted">
                        {g.width}×{g.height}
                      </span>
                    </figcaption>
                    <div className="mt-2 flex gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(g.id);
                          setParams(g.params ?? session.params);
                        }}
                        className="rounded border border-edge px-2 py-1 hover:border-accent"
                      >
                        Tune this one
                      </button>
                      <a
                        href={downloadOneUrl(session.session_id, g.id, format)}
                        className="rounded border border-edge px-2 py-1 hover:border-accent"
                      >
                        Download
                      </a>
                    </div>
                  </figure>
                ))}
              </div>

              {session.groups.some((g) => g.state === "error") && (
                <ul className="space-y-1 text-sm text-red-300">
                  {session.groups
                    .filter((g) => g.state === "error")
                    .map((g) => (
                      <li key={g.id}>
                        {g.filenames[0] ?? g.id}: {g.error}
                      </li>
                    ))}
                </ul>
              )}
            </section>

            <div className="space-y-4">
              <Adjustments
                title={target ? `Tuning ${target.filenames[0] ?? "set"}` : "All images"}
                params={params}
                disabled={processing}
                onChange={(next) => queueAdjust(next, target?.id ?? null)}
                onReset={() => queueAdjust(DEFAULT_PARAMS, target?.id ?? null)}
                footer={
                  target && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(null);
                        setParams(session.params);
                      }}
                      className="w-full rounded-lg border border-edge px-3 py-2 text-sm text-muted hover:text-foreground"
                    >
                      Back to all images
                    </button>
                  )
                }
              />

              <div className="rounded-xl border border-edge bg-panel p-4">
                <h3 className="mb-3 text-sm font-semibold tracking-wide uppercase text-muted">
                  Export
                </h3>
                <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
                  {(["jpeg", "tiff"] as Format[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFormat(f)}
                      className={`rounded-lg border px-3 py-2 ${
                        format === f
                          ? "border-accent bg-accent/10"
                          : "border-edge hover:border-accent"
                      }`}
                    >
                      {f === "jpeg" ? "JPEG 95% sRGB" : "16-bit TIFF"}
                    </button>
                  ))}
                </div>
                <a
                  href={downloadZipUrl(session.session_id, format)}
                  aria-disabled={!done.length}
                  className={`block rounded-lg bg-accent px-4 py-2.5 text-center font-medium text-black hover:brightness-110 ${
                    done.length ? "" : "pointer-events-none opacity-40"
                  }`}
                >
                  Download all as ZIP ({done.length})
                </a>
                <p className="mt-2 text-xs text-muted">
                  Temporary files are removed when you clear the session, and swept
                  automatically after 24 hours.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function Progress({ groups }: { groups: Group[] }) {
  const finished = groups.filter((g) => g.state === "done" || g.state === "error").length;
  const pct = groups.length ? (finished / groups.length) * 100 : 0;

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span>
          {finished} of {groups.length} sets merged
        </span>
        <span className="text-muted">{Math.round(pct)}%</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-panel-raised"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Merge progress"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {groups.map((g, i) => (
          <li
            key={g.id}
            title={`${g.filenames[0] ?? `Set ${i + 1}`} — ${g.state}`}
            className={`h-1.5 w-6 rounded-full ${
              g.state === "done"
                ? "bg-accent"
                : g.state === "running"
                  ? "animate-pulse bg-accent/60"
                  : g.state === "error"
                    ? "bg-red-400"
                    : "bg-edge"
            }`}
          />
        ))}
      </ul>
    </section>
  );
}
