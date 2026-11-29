"use client";

import { useEffect, useRef } from "react";

/**
 * Slow monochrome light drift on a half-resolution canvas. It is GPU-friendly
 * and sits behind the translucent chrome. The photo stage is a flat matte
 * colour, so this never touches exposure judgment.
 */
export default function AmbientBackground({ paused }: { paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let raf = 0;
    const t0 = performance.now();

    const resize = () => {
      canvas.width = Math.ceil(window.innerWidth / 2);
      canvas.height = Math.ceil(window.innerHeight / 2);
    };

    const draw = (t: number) => {
      const { width: w, height: h } = canvas;
      ctx.clearRect(0, 0, w, h);
      const s = (t / 1000) * 0.035; // one slow cycle takes minutes
      const spots: [number, number, number][] = [
        [0.3 + 0.15 * Math.sin(s), 0.35 + 0.1 * Math.cos(s * 0.8), 0.055],
        [0.72 + 0.12 * Math.cos(s * 0.7), 0.62 + 0.12 * Math.sin(s * 1.1), 0.045],
        [0.5 + 0.2 * Math.sin(s * 0.5 + 1), 0.9 + 0.06 * Math.cos(s), 0.035],
      ];
      for (const [x, y, a] of spots) {
        const cx = x * w;
        const cy = y * h;
        const r = Math.max(w, h) * 0.6;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    };

    const loop = (now: number) => {
      draw(now - t0);
      raf = requestAnimationFrame(loop);
    };

    resize();
    window.addEventListener("resize", resize);
    if (paused) draw(0);
    else raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [paused]);

  return (
    <>
      <canvas
        ref={ref}
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
      />
      <div aria-hidden className="grain pointer-events-none fixed inset-0 -z-10" />
    </>
  );
}
