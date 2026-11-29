"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Layers, RotateCcw, Save, Trash2 } from "lucide-react";
import { DEFAULT_FUSION, type Fusion, type Params } from "@/lib/api";
import type { Analysis } from "@/lib/analyze";
import type { Preset } from "@/lib/presets";
import { ICON } from "@/lib/icons";

type Key = keyof Omit<Params, "auto_wb">;

type SliderSpec<K extends string> = {
  key: K;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit?: string;
  signed?: boolean;
};

const TONE: SliderSpec<Key>[] = [
  { key: "exposure", label: "Exposure", min: -3, max: 3, step: 0.05, def: 0, unit: "EV", signed: true },
  { key: "contrast", label: "Contrast", min: 0, max: 1, step: 0.01, def: 0.25 },
  { key: "highlights", label: "Highlights", min: 0, max: 1, step: 0.01, def: 0.25 },
  { key: "shadows", label: "Shadows", min: 0, max: 1, step: 0.01, def: 0.2 },
  { key: "whites", label: "Whites", min: -1, max: 1, step: 0.01, def: 0, signed: true },
  { key: "blacks", label: "Blacks", min: -1, max: 1, step: 0.01, def: 0, signed: true },
  { key: "clarity", label: "Clarity", min: 0, max: 4, step: 0.05, def: 1.2 },
  { key: "sharpen", label: "Sharpening", min: 0, max: 1.5, step: 0.01, def: 0.35 },
];

const COLOR: SliderSpec<Key>[] = [
  { key: "warmth", label: "Temperature", min: -1, max: 1, step: 0.01, def: 0, signed: true },
  { key: "tint", label: "Tint", min: -1, max: 1, step: 0.01, def: 0, signed: true },
  { key: "vibrance", label: "Vibrance", min: 0, max: 1, step: 0.01, def: 0.15 },
  { key: "saturation", label: "Saturation", min: -1, max: 1, step: 0.01, def: 0, signed: true },
];

const GEOMETRY: SliderSpec<Key>[] = [
  { key: "rotate", label: "Rotate", min: -10, max: 10, step: 0.1, def: 0, unit: "°", signed: true },
  { key: "perspective", label: "Vertical perspective", min: -1, max: 1, step: 0.01, def: 0, signed: true },
];

const FUSION: SliderSpec<keyof Omit<Fusion, "align">>[] = [
  { key: "w_exposure", label: "Exposure weight", min: 0, max: 2, step: 0.05, def: DEFAULT_FUSION.w_exposure },
  { key: "w_contrast", label: "Contrast weight", min: 0, max: 2, step: 0.05, def: DEFAULT_FUSION.w_contrast },
  { key: "w_saturation", label: "Saturation weight", min: 0, max: 2, step: 0.05, def: DEFAULT_FUSION.w_saturation },
];

function fmt(v: number, s: SliderSpec<string>): string {
  const sign = s.signed && v > 0 ? "+" : "";
  return `${sign}${v.toFixed(s.step < 0.1 ? 2 : 1)}${s.unit ? ` ${s.unit}` : ""}`;
}

/** Range input with a tabular readout. Double-click resets to its default. */
function Slider<K extends string>({
  spec,
  value,
  onChange,
  disabled,
}: {
  spec: SliderSpec<K>;
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-xs text-foreground/90">
        <span>{spec.label}</span>
        <span className="font-mono tabular-nums text-muted">{fmt(value, spec)}</span>
      </span>
      <input
        type="range"
        className="w-full"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={value}
        disabled={disabled}
        title="Double-click to reset"
        onDoubleClick={() => onChange(spec.def)}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Section({ title, children, defaultOpen = true }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group border-t border-white/[0.08] first:border-t-0">
      <summary className="flex cursor-pointer list-none items-center justify-between py-3 text-[11px] font-semibold tracking-[0.12em] uppercase text-muted hover:text-foreground">
        {title}
        <span className="text-base leading-none transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="space-y-3 pb-4">{children}</div>
    </details>
  );
}

function Histogram({ analysis }: { analysis: Analysis | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!analysis) return;
    const [r, g, b, l] = analysis.hist;
    const peak = Math.max(1, ...l) * 0.9;
    const bin = c.width / 256;
    const area = (h: Uint32Array, fill: string) => {
      ctx.beginPath();
      ctx.moveTo(0, c.height);
      for (let i = 0; i < 256; i++) {
        ctx.lineTo(i * bin, c.height - Math.min(1, h[i] / peak) * c.height);
      }
      ctx.lineTo(c.width, c.height);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    area(l, "rgba(255,255,255,0.16)");
    area(r, "rgba(255,90,90,0.22)");
    area(g, "rgba(90,220,140,0.20)");
    area(b, "rgba(90,150,255,0.22)");
  }, [analysis]);

  return (
    <canvas
      ref={ref}
      width={256}
      height={72}
      aria-label="Live RGB histogram"
      className="block h-[72px] w-full rounded-md border border-white/[0.08] bg-[#0b0b0d]"
    />
  );
}

export default function Inspector({
  title,
  params,
  onChange,
  onReset,
  disabled,
  analysis,
  fusion,
  onFusionChange,
  onRemerge,
  canRemerge,
  presets,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  footer,
}: {
  title: string;
  params: Params;
  onChange: (next: Params) => void;
  onReset: () => void;
  disabled: boolean;
  analysis: Analysis | null;
  fusion: Fusion;
  onFusionChange: (next: Fusion) => void;
  onRemerge: () => void;
  canRemerge: boolean;
  presets: Preset[];
  onApplyPreset: (p: Preset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (name: string) => void;
  footer?: ReactNode;
}) {
  const [presetName, setPresetName] = useState("");
  const set = (key: Key, v: number) => onChange({ ...params, [key]: v });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
        <h2 className="truncate text-sm font-medium" title={title}>{title}</h2>
        <button
          type="button"
          onClick={onReset}
          disabled={disabled}
          title="Reset every slider"
          className="flex items-center gap-1 text-xs text-muted hover:text-foreground disabled:opacity-40"
        >
          <RotateCcw size={13} {...ICON} /> Reset
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        <div className="mt-3">
          <Histogram analysis={analysis} />
        </div>

        <Section title="Tone">
          {TONE.map((s) => (
            <Slider key={s.key} spec={s} value={params[s.key]} disabled={disabled} onChange={(v) => set(s.key, v)} />
          ))}
        </Section>

        <Section title="Color">
          {COLOR.map((s) => (
            <Slider key={s.key} spec={s} value={params[s.key]} disabled={disabled} onChange={(v) => set(s.key, v)} />
          ))}
          <label className="flex items-center gap-2 pt-1 text-xs">
            <input
              type="checkbox"
              checked={params.auto_wb}
              disabled={disabled}
              onChange={(e) => onChange({ ...params, auto_wb: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Auto white balance (neutralise cast)
          </label>
        </Section>

        <Section title="HDR & Geometry">
          {GEOMETRY.map((s) => (
            <Slider key={s.key} spec={s} value={params[s.key]} disabled={disabled} onChange={(v) => set(s.key, v)} />
          ))}
          <div className="border-t border-white/[0.08] pt-3">
            <p className="mb-2 text-[11px] text-muted">Fusion. Changing these re-merges the set.</p>
            <label className="mb-3 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={fusion.align}
                disabled={disabled}
                onChange={(e) => onFusionChange({ ...fusion, align: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Align frames (AlignMTB)
            </label>
            <div className="space-y-3">
              {FUSION.map((s) => (
                <Slider
                  key={s.key}
                  spec={s}
                  value={fusion[s.key]}
                  disabled={disabled}
                  onChange={(v) => onFusionChange({ ...fusion, [s.key]: v })}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={onRemerge}
              disabled={disabled || !canRemerge}
              className="mt-3 w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs hover:border-accent disabled:opacity-40"
            >
              Re-merge this set
            </button>
          </div>
        </Section>

        <Section title="Presets" defaultOpen={false}>
          <div className="flex gap-2">
            <input
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Preset name"
              maxLength={40}
              className="min-w-0 flex-1 rounded-md border border-white/[0.08] bg-black/30 px-2 py-1.5 text-xs outline-none focus:border-accent"
            />
            <button
              type="button"
              disabled={!presetName.trim()}
              onClick={() => {
                onSavePreset(presetName.trim());
                setPresetName("");
              }}
              title="Save current sliders as a preset"
              className="flex items-center gap-1 rounded-md border border-white/[0.08] px-2 text-xs hover:border-accent disabled:opacity-40"
            >
              <Save size={13} {...ICON} /> Save
            </button>
          </div>
          {presets.length === 0 && <p className="text-xs text-muted">No presets yet.</p>}
          <ul className="space-y-1">
            {presets.map((p) => (
              <li key={p.name} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onApplyPreset(p)}
                  disabled={disabled}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/[0.05] disabled:opacity-40"
                >
                  <Layers size={13} {...ICON} className="shrink-0 text-muted" />
                  <span className="truncate">{p.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeletePreset(p.name)}
                  title={`Delete ${p.name}`}
                  className="rounded-md p-1.5 text-muted hover:text-red-300"
                >
                  <Trash2 size={13} {...ICON} />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      {footer && <div className="border-t border-white/[0.08] p-4">{footer}</div>}
    </div>
  );
}

