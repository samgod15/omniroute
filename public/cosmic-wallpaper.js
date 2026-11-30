/**
 * Claude Code Studio — ambient background.
 *
 * A quiet, slow field rather than a scene:
 *  - Soft light fields are painted at 1/6 resolution and upscaled with high-quality
 *    smoothing. Gradients stay smooth and the per-frame cost stays small.
 *  - A pre-rendered grain tile is laid over the field so gradients never band.
 *  - A sparse starfield with two depth tiers and a faint pointer parallax (dark theme only).
 *  - Capped at 30 fps, paused while the tab is hidden, and a single static frame
 *    when the user prefers reduced motion.
 *
 * Public API (unchanged): window.CosmicWallpaper = { init, start, stop, setMode, cycleMode, getMode }
 * Modes: 'full' (field + stars), 'stars' (stars only), 'off' (canvas hidden).
 */

(function () {
  'use strict';

  const MODES = ['full', 'stars', 'off'];
  const STORAGE_KEY = 'claude-web-cosmic-mode';
  const FRAME_MS = 1000 / 30;
  const FIELD_DIV = 6;               // field resolution = 1/6 of the canvas
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let currentMode = MODES.includes(localStorage.getItem(STORAGE_KEY)) ? localStorage.getItem(STORAGE_KEY) : 'full';
  let canvas = null;
  let ctx = null;
  let field = null;
  let fieldCtx = null;
  let grain = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let stars = [];
  let pointer = { x: 0.5, y: 0.5, sx: 0.5, sy: 0.5 };
  let rafId = null;
  let lastFrame = 0;
  let running = false;

  // ------------------------------------------------------------------ setup

  function init() {
    canvas = document.getElementById('cosmicCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d', { alpha: false });
    field = document.createElement('canvas');
    fieldCtx = field.getContext('2d');
    grain = makeGrain(160);

    resize();
    bindEvents();
    applyMode();
    if (currentMode !== 'off') start();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width || window.innerWidth;
    height = rect.height || window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    field.width = Math.max(2, Math.round(width / FIELD_DIV));
    field.height = Math.max(2, Math.round(height / FIELD_DIV));
    initStars();
    if (reducedMotion || !running) render(0);
  }

  function initStars() {
    const count = Math.min(Math.floor((width * height) / 7000), 260);
    stars = [];
    // Deterministic-enough scatter; two depth tiers give parallax depth without clutter.
    for (let i = 0; i < count; i++) {
      const far = Math.random() < 0.72;
      stars.push({
        x: Math.random(),
        y: Math.random(),
        r: far ? 0.45 + Math.random() * 0.35 : 0.9 + Math.random() * 0.6,
        depth: far ? 0.25 : 0.9,
        a: far ? 0.25 + Math.random() * 0.3 : 0.55 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
        speed: 0.25 + Math.random() * 0.5
      });
    }
  }

  function makeGrain(size) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const g = tile.getContext('2d');
    const img = g.createImageData(size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() < 0.5 ? 0 : 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 9;          // very low alpha: dithering, not texture
    }
    g.putImageData(img, 0, 0);
    return ctx ? ctx.createPattern(tile, 'repeat') : tile;
  }

  function bindEvents() {
    window.addEventListener('resize', debounce(() => {
      resize();
    }, 150));

    const surface = document.querySelector('.main-workspace') || window;
    surface.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = (e.clientX - rect.left) / Math.max(rect.width, 1);
      pointer.y = (e.clientY - rect.top) / Math.max(rect.height, 1);
    }, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else if (currentMode !== 'off' && !reducedMotion) startLoop();
    });
  }

  // ------------------------------------------------------------------ loop

  function start() {
    if (!canvas || currentMode === 'off') return;
    running = true;
    if (reducedMotion) { render(0); return; }
    startLoop();
  }

  function stop() {
    running = false;
    stopLoop();
  }

  function startLoop() {
    if (rafId || document.hidden) return;
    lastFrame = 0;
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
  }

  function tick(now) {
    rafId = null;
    if (!running || document.hidden) return;
    if (now - lastFrame >= FRAME_MS) {
      lastFrame = now;
      render(now / 1000);
    }
    rafId = requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ drawing

  function isLight() {
    return document.body.classList.contains('light-theme');
  }

  function render(t) {
    if (!ctx || currentMode === 'off') return;
    const light = isLight();
    pointer.sx += (pointer.x - pointer.sx) * 0.04;
    pointer.sy += (pointer.y - pointer.sy) * 0.04;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = light ? '#f5f4f1' : '#0b0c0e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (currentMode === 'full') drawField(t, light);
    if (!light) drawStars(t);

    // Grain last, so it sits on top of everything.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, width, height);
  }

  function drawField(t, light) {
    const w = field.width;
    const h = field.height;
    fieldCtx.clearRect(0, 0, w, h);
    fieldCtx.globalCompositeOperation = 'source-over';

    const blobs = light
      ? [
          { x: 0.18, y: 0.22, r: 0.7, c: '212,180,131', a: 0.22 },
          { x: 0.86, y: 0.8, r: 0.6, c: '150,170,200', a: 0.16 }
        ]
      : [
          { x: 0.16 + Math.sin(t * 0.045) * 0.04 + (pointer.sx - 0.5) * 0.05, y: 0.2 + Math.cos(t * 0.038) * 0.05, r: 0.62, c: '40,70,110', a: 0.5 },
          { x: 0.86 + Math.cos(t * 0.03) * 0.05, y: 0.78 + Math.sin(t * 0.052) * 0.04 + (pointer.sy - 0.5) * 0.04, r: 0.6, c: '212,180,131', a: 0.13 },
          { x: 0.52 + Math.sin(t * 0.021 + 1.3) * 0.08, y: 0.95 + Math.cos(t * 0.026) * 0.03, r: 0.5, c: '62,50,96', a: 0.3 }
        ];

    const base = Math.max(w, h);
    for (const b of blobs) {
      const cx = b.x * w;
      const cy = b.y * h;
      const rad = b.r * base;
      const g = fieldCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, `rgba(${b.c},${b.a})`);
      g.addColorStop(0.55, `rgba(${b.c},${b.a * 0.35})`);
      g.addColorStop(1, `rgba(${b.c},0)`);
      fieldCtx.fillStyle = g;
      fieldCtx.fillRect(0, 0, w, h);
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(field, 0, 0, width, height);
    ctx.restore();
  }

  function drawStars(t) {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const px = s.x * width + (pointer.sx - 0.5) * 18 * s.depth;
      const py = s.y * height + (pointer.sy - 0.5) * 12 * s.depth;
      const twinkle = 0.85 + Math.sin(t * s.speed + s.phase) * 0.15;
      ctx.globalAlpha = s.a * twinkle;
      ctx.fillStyle = '#e8e9ed';
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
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

  window.CosmicWallpaper = {
    init,
    start,
    stop,
    setMode,
    cycleMode,
    getMode
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
