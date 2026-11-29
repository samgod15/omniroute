"use client";

import { useCallback, useRef, useState } from "react";

const ACCEPT = [
  ".arw", ".dng", ".cr2", ".cr3", ".nef", ".raf", ".orf", ".rw2",
  ".jpg", ".jpeg", ".png", ".tif", ".tiff",
];

export default function Dropzone({
  onFiles,
  busy,
  label = "Drop bracketed shots here",
}: {
  onFiles: (files: File[]) => void;
  busy: boolean;
  label?: string;
}) {
  const [hot, setHot] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const take = useCallback(
    (list: FileList | null) => {
      if (!list) return;
      const files = Array.from(list).filter((f) =>
        ACCEPT.includes(f.name.slice(f.name.lastIndexOf(".")).toLowerCase()),
      );
      if (files.length) onFiles(files);
    },
    [onFiles],
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setHot(true);
      }}
      onDragLeave={() => setHot(false)}
      onDrop={(e) => {
        e.preventDefault();
        setHot(false);
        if (!busy) take(e.dataTransfer.files);
      }}
      className={`rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
        hot ? "border-accent bg-accent/5" : "border-edge bg-panel"
      } ${busy ? "opacity-60" : ""}`}
    >
      <p className="text-lg font-medium">{label}</p>
      <p className="mt-1 text-sm text-muted">
        RAW (.ARW .DNG .CR2 .CR3 .NEF) or JPEG / PNG / TIFF — 30 to 100+ files at once
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="mt-5 rounded-lg bg-panel-raised px-4 py-2 text-sm font-medium border border-edge hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        Choose files
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT.join(",")}
        className="sr-only"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = ""; // let the same file be picked again after a reset
        }}
      />
    </div>
  );
}
