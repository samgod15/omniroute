"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ICON } from "@/lib/icons";

export type ViewMode = "split" | "single" | "side";
export type ViewerHandle = { fit: () => void; actual: () => void; toggleFit: () => void };

type View = { fit: boolean; k: number; ox: number; oy: number };
const FIT: View = { fit: true, k: 1, ox: 0, oy: 0 };
const GAP = 4; // px between the two panes in side-by-side
const MAX_K = 4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Props = {
  before: string;
  after: string;
  /** Preview dimensions; both layers are drawn at this size so they stay aligned. */
  nw: number;
  nh: number;
  mode: ViewMode;
  /** Holding \ or Space shows the unedited BEFORE in full. */
  peek: boolean;
  clipUrl: string | null;
  beforeLabel: string;
  onZoom: (pct: number, fit: boolean) => void;
};

/**
 * Before/after canvas. Before and after share one transform (scale and offset),
 * so zooming and panning keep the two layers pixel-locked.
 */
const Viewer = forwardRef<ViewerHandle, Props>(function Viewer(
  { before, after, nw, nh, mode, peek, clipUrl, beforeLabel, onZoom },
  ref,
) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "pan"; x: number; y: number } | { kind: "split" } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>(FIT);
  const [split, setSplit] = useState(50);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setSize({ w: e.contentRect.width, h: e.contentRect.height }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const paneW = mode === "side" ? (size.w - GAP) / 2 : size.w;
  const paneH = size.h;
  const fitK = nw && nh && paneW > 0 && paneH > 0 ? Math.min(paneW / nw, paneH / nh) * 0.96 : 1;
  const K = view.fit ? fitK : view.k;
  const dispW = nw * K;
  const dispH = nh * K;
  const left = (paneW - dispW) / 2 + (view.fit ? 0 : view.ox);
  const top = (paneH - dispH) / 2 + (view.fit ? 0 : view.oy);
  const pct = Math.round(K * 100);

  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  useEffect(() => {
    onZoomRef.current(pct, view.fit);
  }, [pct, view.fit]);

  useImperativeHandle(
    ref,
    () => ({
      fit: () => setView(FIT),
      actual: () => setView({ fit: false, k: 1, ox: 0, oy: 0 }),
      toggleFit: () =>
        setView((v) => (v.fit ? { fit: false, k: 1, ox: 0, oy: 0 } : FIT)),
    }),
    [],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-handle]")) return;
    drag.current = { kind: "pan", x: e.clientX, y: e.clientY };
    box.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !box.current) return;
    if (d.kind === "split") {
      const x = e.clientX - box.current.getBoundingClientRect().left;
      setSplit(clamp(((x - left) / dispW) * 100, 0, 100));
      return;
    }
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!dx && !dy) return;
    // panning a fitted image switches to free zoom at the same scale, so nothing jumps
    setView((v) => {
      const base = v.fit ? { fit: false, k: fitK, ox: 0, oy: 0 } : v;
      return { ...base, ox: base.ox + dx, oy: base.oy + dy };
    });
  };

  const endDrag = () => {
    drag.current = null;
  };

  /** Zoom toward the cursor, keeping the image point under it fixed. */
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !nw) return;
    const inRight = mode === "side" && e.clientX - rect.left > paneW + GAP;
    const cx = e.clientX - rect.left - (inRight ? paneW + GAP : 0) - paneW / 2;
    const cy = e.clientY - rect.top - paneH / 2;
    setView((v) => {
      const baseK = v.fit ? fitK : v.k;
      const newK = clamp(baseK * Math.exp(-e.deltaY * 0.0015), fitK, MAX_K);
      const ratio = newK / baseK;
      const curX = v.fit ? 0 : v.ox;
      const curY = v.fit ? 0 : v.oy;
      return {
        fit: false,
        k: newK,
        ox: cx - (cx - curX) * ratio,
        oy: cy - (cy - curY) * ratio,
      };
    });
  };

  const onHandleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 5 : 1;
    if (e.key === "ArrowLeft") setSplit((s) => clamp(s - step, 0, 100));
    else if (e.key === "ArrowRight") setSplit((s) => clamp(s + step, 0, 100));
    else if (e.key === "Home") setSplit(0);
    else if (e.key === "End") setSplit(100);
    else return;
    e.preventDefault();
  };

  if (!nw || !nh) return null;

  const splitX = left + (dispW * split) / 100;
  const showSplit = mode === "split" && !peek;

  /** One image stack. `offX` places it in the right-hand pane for side-by-side. */
  const stack = (offX: number, layer: "before" | "after") => (
    <div
      key={layer}
      className="absolute"
      style={{ left: offX + left, top, width: dispW, height: dispH }}
    >
      {layer === "after" ? (
        <img src={after} alt="" draggable={false} className="block h-full w-full select-none" />
      ) : (
        <img
          src={before}
          alt=""
          draggable={false}
          className="block h-full w-full select-none"
        />
      )}
      {layer === "after" && clipUrl && (
        <img
          src={clipUrl}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      )}
    </div>
  );

  const pill = (text: string, x: number, align: "left" | "right") => (
    <span
      className={`pointer-events-none absolute top-3 rounded-md bg-black/60 px-2 py-0.5 text-[11px] tracking-wider text-white/90 backdrop-blur ${
        align === "left" ? "" : "text-right"
      }`}
      style={{ [align]: x }}
    >
      {text}
    </span>
  );

  return (
    <div
      ref={box}
      role="group"
      aria-label="Before and after preview"
      className="relative h-full w-full touch-none overflow-hidden select-none cursor-grab active:cursor-grabbing bg-[#111113]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onWheel={onWheel}
    >
      {mode === "side" ? (
        <>
          <div className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: paneW }}>
            <div className="absolute inset-0">{stack(0, "before")}</div>
          </div>
          <div
            className="absolute inset-y-0 overflow-hidden"
            style={{ left: paneW + GAP, width: paneW }}
          >
            <div className="absolute inset-0">{stack(0, "after")}</div>
          </div>
          {pill(beforeLabel, 12, "left")}
          {pill("AFTER", paneW + GAP + 12, "left")}
        </>
      ) : peek ? (
        stack(0, "before")
      ) : (
        stack(0, "after")
      )}

      {showSplit && (
        <>
          <div
            className="absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
          >
            {stack(0, "before")}
          </div>
          <div
            className="pointer-events-none absolute inset-y-0 w-px bg-white/85"
            style={{ left: splitX }}
          />
          <div
            data-handle
            role="slider"
            tabIndex={0}
            aria-label="Before and after divider. Left and right arrows fine-tune."
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(split)}
            title="Drag, or use ← → to fine-tune"
            onPointerDown={(e) => {
              drag.current = { kind: "split" };
              box.current?.setPointerCapture(e.pointerId);
              e.stopPropagation();
            }}
            onKeyDown={onHandleKey}
            className="absolute top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border border-white/85 bg-black/45 text-white backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            style={{ left: splitX }}
          >
            <ChevronLeft size={14} {...ICON} />
            <ChevronRight size={14} {...ICON} className="-ml-1.5" />
          </div>
          {pill("BEFORE", 12, "left")}
          {pill("AFTER", 12, "right")}
        </>
      )}

      {mode === "single" && peek && pill(`${beforeLabel} · held`, 12, "left")}
      {mode === "single" && !peek && pill("AFTER", 12, "right")}
    </div>
  );
});

export default Viewer;
