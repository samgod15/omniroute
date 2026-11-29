"use client";

import { useCallback, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { ICON } from "@/lib/icons";

export const ACCEPT = [
  ".arw", ".dng", ".cr2", ".cr3", ".nef", ".raf", ".orf", ".rw2",
  ".jpg", ".jpeg", ".png", ".tif", ".tiff",
];

export function acceptedFiles(list: FileList | File[]): File[] {
  return Array.from(list).filter((f) =>
    ACCEPT.includes(f.name.slice(f.name.lastIndexOf(".")).toLowerCase()),
  );
}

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
      const files = acceptedFiles(list);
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
      className={`rounded-2xl border border-dashed bg-[#141417]/70 p-12 text-center backdrop-blur-xl transition-colors ${
        hot ? "border-accent bg-accent/5" : "border-white/[0.14]"
      } ${busy ? "opacity-60" : ""}`}
    >
      <Upload size={28} {...ICON} className="mx-auto text-muted" />
      <p className="mt-4 text-lg font-medium">{label}</p>
      <p className="mt-1 text-sm text-muted">
        RAW (.ARW .DNG .CR2 .CR3 .NEF) or JPEG / PNG / TIFF. 30 to 100+ files at once.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="mt-6 rounded-lg border border-white/[0.1] bg-white/[0.04] px-4 py-2 text-sm font-medium hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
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
