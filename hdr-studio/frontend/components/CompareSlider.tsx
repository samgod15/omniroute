"use client";

import { useState } from "react";

/**
 * Before/after wipe. The handle is a real range input so it works with the
 * keyboard and screen readers; the visuals sit behind it.
 */
export default function CompareSlider({
  before,
  after,
  alt,
}: {
  before: string;
  after: string;
  alt: string;
}) {
  const [pos, setPos] = useState(50);

  return (
    <div className="relative select-none overflow-hidden rounded-lg bg-black">
      {/* the merged result sets the box size; the original is clipped over it */}
      <img src={after} alt={`${alt}, merged and polished`} className="block w-full" />
      <img
        src={before}
        alt={`${alt}, middle exposure before merging`}
        className="pointer-events-none absolute inset-0 h-full w-full"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      />

      <div
        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/80"
        style={{ left: `${pos}%` }}
      >
        <div className="absolute top-1/2 left-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/80 bg-black/40 backdrop-blur-sm" />
      </div>

      <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs tracking-wide text-white/90">
        BEFORE
      </span>
      <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/60 px-2 py-0.5 text-xs tracking-wide text-white/90">
        AFTER
      </span>

      <input
        type="range"
        min={0}
        max={100}
        step={0.5}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label={`${alt}: reveal before or after`}
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}
