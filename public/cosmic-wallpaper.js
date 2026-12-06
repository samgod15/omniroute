/**
 * Claude Code Studio — ambient background: "signal traces".
 *
 * A faint map of routing traces (straight runs with 45° bends, like a circuit board
 * or a transit map) with a few soft pulses gliding along them. When a pulse arrives,
 * its end node gives a small ring. Quiet by design:
 *  - The trace map is pre-rendered once per resize/theme change; each frame only
 *    draws the moving pulses and a faint glow that follows the pointer.
 *  - Capped at 30 fps, paused while the tab is hidden, a single static frame when
 *    the user prefers reduced motion. Follows the dark/light theme.
 *
 * Public API (unchanged): window.CosmicWallpaper = { init, start, stop, setMode, cycleMode, getMode }
 * Modes: 'full' (traces + pulses), 'stars' (traces only; key kept for saved settings), 'off'.
 */

(function () {
  'use strict';

  const MODES = ['full', 'stars', 'off'];
  const STORAGE_KEY = 'claude-web-cosmic-mode';
  const FRAME_MS = 1000 / 30;
  const CELL = 34;                 // grid pitch in CSS px
  const TAIL = 130;                // pulse tail length in CSS px
  const SAMPLE = 6;                // tail sampling step in CSS px
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 8 directions; diagonals land on grid points too
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  let currentMode = MODES.includes(localStorage.getItem(STORAGE_KEY)) ? localStorage.getItem(STORAGE_KEY) : 'full';
  let canvas = null, ctx = null, layer = null, layerCtx = null;
  let width = 0, height = 0, dpr = 1;
  let traces = [], pulses = [], rings = [];
  let palette = null;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0, active: false };
  let rafId = null, lastFrame = 0, lastTime = 0, running = false, nextSpawn = 0;

  // ------------------------------------------------------------------ theme

  function readPalette() {
    const light = document.body.classList.contains('light-theme');
    return light
      ? { trace: 'rgba(40, 52, 100, 0.075)', node: 'rgba(40, 52, 100, 0.17)', a: [201, 133, 16], b: [20, 156, 139], strength: 0.6, glow: 0.05 }
      : { trace: 'rgba(150, 165, 220, 0.06)', node: 'rgba(150, 165, 220, 0.15)', a: [245, 181, 68], b: [94, 211, 196], strength: 0.85, glow: 0.045 };
  }

  // ------------------------------------------------------------------ setup

  function init() {
    canvas = document.getElementById('cosmicCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    layer = document.createElement('canvas');
    layerCtx = layer.getContext('2d');
    palette = readPalette();

    resize();
    applyMode();
    window.addEventListener('resize', debounce(() => { resize(); if (!running) drawFrame(); }, 150));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop(); else if (currentMode !== 'off') start();
    });
    const host = canvas.parentElement || document.body;
    host.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
      if (!pointer.active) { pointer.sx = pointer.x; pointer.sy = pointer.y; pointer.active = true; }
    }, { passive: true });
    host.addEventListener('pointerleave', () => { pointer.active = false; });
    // Re-tint when the theme class on <body> changes
    new MutationObserver(() => {
      palette = readPalette();
      for (const p of pulses) p.color = p.isA ? palette.a : palette.b;
      renderLayer();
      if (!running) drawFrame();
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

    if (currentMode !== 'off') start();
  }

  function resize() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width || canvas.parentElement.clientWidth);
    height = Math.max(1, rect.height || canvas.parentElement.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = layer.width = Math.round(width * dpr);
    canvas.height = layer.height = Math.round(height * dpr);
    buildTraces();
    renderLayer();
    pulses = []; rings = [];
  }

  // ------------------------------------------------------------------ traces

  function buildTraces() {
    traces = [];
    const cols = Math.ceil(width / CELL) + 2, rows = Math.ceil(height / CELL) + 2;
    const count = Math.min(56, Math.max(14, Math.round((width * height) / 24000)));
    const used = new Set();
    for (let t = 0; t < count; t++) {
      let gx = Math.floor(Math.random() * cols) - 1, gy = Math.floor(Math.random() * rows) - 1;
      let dir = Math.floor(Math.random() * 4) * 2;            // start on a straight run
      const pts = [[gx * CELL, gy * CELL]];
      const segs = 3 + Math.floor(Math.random() * 5);
      for (let s = 0; s < segs; s++) {
        const len = 2 + Math.floor(Math.random() * 6);
        let blocked = false, moved = 0;
        for (let k = 0; k < len; k++) {
          const nx = gx + DIRS[dir][0], ny = gy + DIRS[dir][1];
          const key = nx + ',' + ny;
          if (used.has(key)) { blocked = true; break; }
          used.add(key); gx = nx; gy = ny; moved++;
        }
        if (moved) pts.push([gx * CELL, gy * CELL]);
        if (blocked) break;
        dir = (dir + (Math.random() < 0.5 ? 1 : 7)) % 8;      // 45° bend either way
      }
      if (pts.length < 3) continue;
      const lens = [0];
      for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      traces.push({ pts, lens, total: lens[lens.length - 1] });
    }
  }

  function renderLayer() {
    if (!layerCtx) return;
    layerCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layerCtx.clearRect(0, 0, width, height);
    layerCtx.lineJoin = 'round';
    layerCtx.lineCap = 'round';
    layerCtx.lineWidth = 1;
    layerCtx.strokeStyle = palette.trace;
    for (const tr of traces) {
      layerCtx.beginPath();
      tr.pts.forEach(([x, y], i) => (i ? layerCtx.lineTo(x, y) : layerCtx.moveTo(x, y)));
      layerCtx.stroke();
    }
    layerCtx.strokeStyle = palette.node;
    layerCtx.fillStyle = palette.node;
    for (const tr of traces) {
      for (const end of [tr.pts[0], tr.pts[tr.pts.length - 1]]) {
        layerCtx.beginPath();
        layerCtx.arc(end[0], end[1], 2.6, 0, Math.PI * 2);
        layerCtx.stroke();
      }
      for (let i = 1; i < tr.pts.length - 1; i++) {
        layerCtx.beginPath();
        layerCtx.arc(tr.pts[i][0], tr.pts[i][1], 1, 0, Math.PI * 2);
        layerCtx.fill();
      }
    }
  }

  function pointAt(tr, d) {
    d = Math.max(0, Math.min(tr.total, d));
    let i = 1;
    while (i < tr.lens.length - 1 && tr.lens[i] < d) i++;
    const seg = tr.lens[i] - tr.lens[i - 1] || 1;
    const k = (d - tr.lens[i - 1]) / seg;
    const [x0, y0] = tr.pts[i - 1], [x1, y1] = tr.pts[i];
    return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
  }

  // ------------------------------------------------------------------ pulses

  function spawnPulse() {
    if (!traces.length) return;
    const isA = Math.random() < 0.62;
    pulses.push({
      tr: traces[Math.floor(Math.random() * traces.length)],
      forward: Math.random() < 0.5,
      d: 0,
      speed: 55 + Math.random() * 75,                       // CSS px per second
      isA, color: isA ? palette.a : palette.b
    });
  }

  function step(dt) {
    if (currentMode === 'full') {
      const maxPulses = Math.min(9, Math.max(3, Math.round(traces.length / 6)));
      nextSpawn -= dt;
      if (nextSpawn <= 0 && pulses.length < maxPulses) {
        spawnPulse();
        nextSpawn = 0.5 + Math.random() * 1.6;
      }
    }
    for (const p of pulses) {
      p.d += p.speed * dt;
      if (!p.arrived && p.d >= p.tr.total) {
        p.arrived = true;
        const end = p.forward ? p.tr.pts[p.tr.pts.length - 1] : p.tr.pts[0];
        rings.push({ x: end[0], y: end[1], t: 0, color: p.color });
      }
    }
    pulses = pulses.filter((p) => p.d - TAIL < p.tr.total);
    for (const r of rings) r.t += dt;
    rings = rings.filter((r) => r.t < 1.1);
    const k = Math.min(1, dt * 4);
    pointer.sx += (pointer.x - pointer.sx) * k;
    pointer.sy += (pointer.y - pointer.sy) * k;
  }

  function drawPulse(p) {
    const { tr, forward } = p;
    const head = Math.min(p.d, tr.total);
    const tail = Math.max(0, p.d - TAIL);
    if (head <= tail) return;
    const pos = (d) => pointAt(tr, forward ? d : tr.total - d);
    const [c0, c1, c2] = p.color;
    const s = palette.strength;
    // Sample the tail so it follows bends; alpha rises towards the head.
    // A pulse that has arrived keeps sliding its tail in, so it fades out at the node.
    const n = Math.max(2, Math.ceil((head - tail) / SAMPLE));
    let prev = pos(tail);
    for (let i = 1; i <= n; i++) {
      const d = tail + ((head - tail) * i) / n;
      const cur = pos(d);
      const alpha = Math.pow((d - (p.d - TAIL)) / TAIL, 2) * s;
      ctx.beginPath();
      ctx.moveTo(prev[0], prev[1]);
      ctx.lineTo(cur[0], cur[1]);
      ctx.strokeStyle = `rgba(${c0}, ${c1}, ${c2}, ${alpha * 0.2})`;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = `rgba(${c0}, ${c1}, ${c2}, ${alpha})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      prev = cur;
    }
    if (p.d < tr.total) {
      const [hx, hy] = pos(head);
      const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, 11);
      g.addColorStop(0, `rgba(${c0}, ${c1}, ${c2}, ${0.5 * s})`);
      g.addColorStop(1, `rgba(${c0}, ${c1}, ${c2}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(hx, hy, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(${c0}, ${c1}, ${c2}, ${s})`;
      ctx.beginPath(); ctx.arc(hx, hy, 1.7, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawFrame() {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(layer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // A faint lamp that follows the pointer
    if (pointer.active && !reducedMotion) {
      const [c0, c1, c2] = palette.a;
      const g = ctx.createRadialGradient(pointer.sx, pointer.sy, 0, pointer.sx, pointer.sy, 260);
      g.addColorStop(0, `rgba(${c0}, ${c1}, ${c2}, ${palette.glow})`);
      g.addColorStop(1, `rgba(${c0}, ${c1}, ${c2}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(pointer.sx - 260, pointer.sy - 260, 520, 520);
    }

    for (const p of pulses) drawPulse(p);
    for (const r of rings) {
      const k = r.t / 1.1;
      const [c0, c1, c2] = r.color;
      ctx.strokeStyle = `rgba(${c0}, ${c1}, ${c2}, ${(1 - k) * 0.6 * palette.strength})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, 3 + k * 16, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------------ loop

  function loop(now) {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    if (now - lastFrame < FRAME_MS) return;
    const dt = Math.min(0.1, (now - (lastTime || now)) / 1000);
    lastFrame = now; lastTime = now;
    step(dt);
    drawFrame();
  }

  function start() {
    if (!canvas || currentMode === 'off') return;
    if (reducedMotion) { drawFrame(); return; }
    if (running) return;
    running = true;
    lastTime = 0;
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
  }

  // ------------------------------------------------------------------ modes

  function applyMode() {
    if (!canvas) return;
    canvas.style.display = currentMode === 'off' ? 'none' : '';
  }

  function setMode(mode) {
    if (!MODES.includes(mode)) return;
    currentMode = mode;
    localStorage.setItem(STORAGE_KEY, mode);
    applyMode();
    if (mode === 'off') { stop(); return; }
    resize();
    start();
    if (!running) drawFrame();
  }

  function cycleMode() {
    const next = MODES[(MODES.indexOf(currentMode) + 1) % MODES.length];
    setMode(next);
    return next;
  }

  function getMode() {
    return currentMode;
  }

  function debounce(fn, ms) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  window.CosmicWallpaper = { init, start, stop, setMode, cycleMode, getMode };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
