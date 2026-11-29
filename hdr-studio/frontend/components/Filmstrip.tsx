"use client";

import { CircleAlert, CircleCheck, Circle, LoaderCircle } from "lucide-react";
import { imageUrl, type Group, type Session } from "@/lib/api";
import { ICON } from "@/lib/icons";

/** Bracket sets along the bottom. Clicking a finished set loads it into the preview. */
export default function Filmstrip({
  session,
  selectedId,
  onSelect,
}: {
  session: Session;
  selectedId: string | null;
  onSelect: (g: Group) => void;
}) {
  return (
    <ul className="flex gap-2 overflow-x-auto overscroll-contain px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {session.groups.map((g, i) => {
        const ready = g.state === "done";
        const active = g.id === selectedId;
        return (
          <li key={g.id} className="shrink-0">
            <button
              type="button"
              disabled={!ready}
              onClick={() => onSelect(g)}
              aria-current={active || undefined}
              title={`${g.filenames[0] ?? `Set ${i + 1}`} · ${g.file_ids.length} frames · ${g.state}`}
              className={`relative flex h-[72px] w-[104px] items-center justify-center overflow-hidden rounded-lg border bg-[#111113] transition-colors ${
                active ? "border-accent" : "border-white/[0.08] hover:border-white/20"
              } disabled:cursor-default`}
            >
              {ready ? (
                <img
                  src={imageUrl(session.session_id, g, "after")}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-[11px] text-muted">Set {i + 1}</span>
              )}
              <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                {g.file_ids.length}x
              </span>
              <span className="absolute right-1 bottom-1 rounded-full bg-black/70 p-0.5">
                {g.state === "done" && <CircleCheck size={12} {...ICON} className="text-accent" />}
                {g.state === "running" && <LoaderCircle size={12} {...ICON} className="animate-spin" />}
                {g.state === "error" && <CircleAlert size={12} {...ICON} className="text-red-300" />}
                {(g.state === "pending") && <Circle size={12} {...ICON} className="text-muted" />}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
