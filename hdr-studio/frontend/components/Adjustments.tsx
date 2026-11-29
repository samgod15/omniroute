"use client";

import type { Params } from "@/lib/api";

type Spec = {
  key: keyof Omit<Params, "auto_wb">;
  label: string;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
};

// Ranges mirror the clamps the API enforces, so the UI can't ask for
// something the backend will quietly reject.
const SLIDERS: Spec[] = [
  { key: "exposure", label: "Exposure", min: -3, max: 3, step: 0.05,
    format: (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)} EV` },
  { key: "contrast", label: "Contrast", min: 0, max: 1, step: 0.01 },
  { key: "highlights", label: "Highlights", min: 0, max: 1, step: 0.01 },
  { key: "shadows", label: "Shadows", min: 0, max: 1, step: 0.01 },
  { key: "vibrance", label: "Vibrance", min: 0, max: 1, step: 0.01 },
  { key: "warmth", label: "Warmth", min: -1, max: 1, step: 0.01 },
  { key: "clarity", label: "Clarity", min: 0, max: 4, step: 0.05 },
  { key: "sharpen", label: "Sharpen", min: 0, max: 1.5, step: 0.01 },
];

export default function Adjustments({
  params,
  onChange,
  onReset,
  disabled,
  title,
  footer,
}: {
  params: Params;
  onChange: (next: Params) => void;
  onReset?: () => void;
  disabled?: boolean;
  title: string;
  footer?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold tracking-wide uppercase text-muted">
          {title}
        </h3>
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            disabled={disabled}
            className="text-xs text-muted underline hover:text-foreground disabled:opacity-50"
          >
            Reset
          </button>
        )}
      </div>

      <div className="space-y-3">
        {SLIDERS.map((s) => (
          <label key={s.key} className="block">
            <span className="flex items-baseline justify-between text-xs">
              <span>{s.label}</span>
              <span className="font-mono text-muted">
                {s.format ? s.format(params[s.key]) : params[s.key].toFixed(2)}
              </span>
            </span>
            <input
              type="range"
              className="w-full"
              min={s.min}
              max={s.max}
              step={s.step}
              value={params[s.key]}
              disabled={disabled}
              onChange={(e) =>
                onChange({ ...params, [s.key]: Number(e.target.value) })
              }
            />
          </label>
        ))}

        <label className="flex items-center gap-2 pt-1 text-xs">
          <input
            type="checkbox"
            checked={params.auto_wb}
            disabled={disabled}
            onChange={(e) => onChange({ ...params, auto_wb: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Neutralise colour cast (auto white balance)
        </label>
      </div>

      {footer && <div className="mt-4">{footer}</div>}
    </div>
  );
}
