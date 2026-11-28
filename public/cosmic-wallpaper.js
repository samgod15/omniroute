/**
 * Claude Code Web Studio - Interactive Cosmic Live Wallpaper
 * Features:
 *  - Multi-layer 3D parallax starfield with organic twinkling
 *  - Photorealistic ringed gas giant (with 3D ring occlusion & planetary shadow)
 *  - Orbiting terrestrial moons with atmospheric glow
 *  - Deep space nebula dust clouds (violet, coral, cyan)
 *  - Interactive mouse gravitational lens & stardust trails
 *  - Gravitational shockwave ripples on click
 *  - Shooting stars / meteors with particle tails
 *  - 60/120 FPS high-performance single-pass render with auto-pause on background tab
 */

(function () {
  'use strict';

  // Modes: 'full' (Planets + Stars + Nebula), 'stars' (Minimal Starfield), 'off' (Disabled)
  let currentMode = localStorage.getItem('claude-web-cosmic-mode') || 'full';

  let canvas = null;
  let ctx = null;
  let animId = null;
  let isRunning = false;

  let width = 0;
  let height = 0;
  let dpr = 1;

  // Mouse & Physics state
  const mouse = {
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    isHovered: false,
    speed: 0,
    lastX: 0,
    lastY: 0
  };

  // Cosmic Entities
  let stars = [];
  let meteors = [];
  let ripples = [];
  let cursorParticles = [];

  // Planet definitions
  const planet1 = {
    // Primary Ringed Giant ("Cronus")
    relX: 0.82,
    relY: 0.26,
    radius: 46,
    ringInner: 58,
    ringOuter: 104,
    ringAngle: -22 * (Math.PI / 180),
    hue: 24, // warm titan / amber-coral tint matching Claude theme
    driftPhase: 0,
    rot: 0
  };

  const planet2 = {
    // Orbiting Cyan Moon ("Selene")
    orbitRadiusX: 130,
    orbitRadiusY: 55,
    orbitSpeed: 0.0006,
    orbitAngle: 0.8,
    radius: 11,
    color: '#38bdf8'
  };

  const planet3 = {
    // Distant Coral Terrestrial ("Ares")
    relX: 0.16,
    relY: 0.72,
    radius: 14,
    color: '#da7756',
    driftPhase: 2.1
  };

  // Nebula clouds
  const nebulae = [
    { relX: 0.75, relY: 0.3, radius: 480, color: 'rgba(99, 102, 241, 0.055)', pulse: 0 },   // Deep Indigo
    { relX: 0.25, relY: 0.65, radius: 420, color: 'rgba(218, 119, 86, 0.045)', pulse: 1.5 }, // Claude Coral
    { relX: 0.5, relY: 0.85, radius: 360, color: 'rgba(14, 165, 233, 0.04)', pulse: 3.0 }    // Cosmic Cyan
  ];

  // --------------------------------------------------------------------------
  // Initialization & Canvas Setup
  // --------------------------------------------------------------------------
  function init() {
    canvas = document.getElementById('cosmicCanvas');
    if (!canvas) return;

    ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    resize();
    initStars();
    bindEvents();

    if (currentMode !== 'off') {
      start();
    }
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2); // Cap at 2 for perf
    const rect = canvas.getBoundingClientRect();
    width = rect.width || window.innerWidth;
    height = rect.height || window.innerHeight;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.scale(dpr, dpr);

    // Initial mouse center
    if (!mouse.isHovered) {
      mouse.x = width * 0.5;
      mouse.y = height * 0.5;
      mouse.targetX = mouse.x;
      mouse.targetY = mouse.y;
    }
  }

  function initStars() {
    stars = [];
    const count = Math.min(Math.floor((width * height) / 4500), 320);

    const starPalettes = [
      'rgba(255, 255, 255,',      // Crisp Pure White
      'rgba(210, 230, 255,',      // Distant Blue-White
      'rgba(255, 235, 200,',      // Warm Starlight
      'rgba(230, 215, 255,'       // Faint Violet
    ];

    for (let i = 0; i < count; i++) {
      const depth = Math.random() * 3 + 1; // 1 = far, 4 = near
      const baseR = (depth * 0.45 + Math.random() * 0.6) * 0.85;
      const palette = starPalettes[Math.floor(Math.random() * starPalettes.length)];

      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        baseX: 0,
        baseY: 0,
        depth: depth,
        r: baseR,
        palette: palette,
        baseAlpha: Math.random() * 0.65 + 0.25,
        twinkleSpeed: Math.random() * 0.03 + 0.01,
        twinklePhase: Math.random() * Math.PI * 2,
        hasFlare: depth > 3.2 && Math.random() > 0.65, // Brightest foreground stars get cross flare
        // Dynamic displacement
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0
      });
    }

    stars.forEach(s => {
      s.baseX = s.x;
      s.baseY = s.y;
    });
  }

  // --------------------------------------------------------------------------
  // Event Listeners
  // --------------------------------------------------------------------------
  function bindEvents() {
    window.addEventListener('resize', debounce(() => {
      resize();
      initStars();
    }, 180));

    // Track mouse over entire workspace
    const workspace = document.querySelector('.main-workspace') || window;

    workspace.addEventListener('mousemove', (e) => {
      const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      mouse.targetX = e.clientX - rect.left;
      mouse.targetY = e.clientY - rect.top;
      mouse.isHovered = true;

      // Spawn subtle stardust trail occasionally when moving
      const dx = mouse.targetX - mouse.lastX;
      const dy = mouse.targetY - mouse.lastY;
      const speed = Math.hypot(dx, dy);
      mouse.speed = speed;
      mouse.lastX = mouse.targetX;
      mouse.lastY = mouse.targetY;

      if (currentMode === 'full' && speed > 5 && Math.random() < 0.22) {
        cursorParticles.push({
          x: mouse.targetX + (Math.random() - 0.5) * 12,
          y: mouse.targetY + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 0.6,
          vy: (Math.random() - 0.5) * 0.6,
          life: 1.0,
          decay: Math.random() * 0.02 + 0.018,
          r: Math.random() * 1.5 + 0.6,
          color: Math.random() > 0.5 ? '#da7756' : '#38bdf8'
        });
      }
    });

    workspace.addEventListener('mouseleave', () => {
      mouse.isHovered = false;
      mouse.targetX = width * 0.5;
      mouse.targetY = height * 0.5;
    });

    // Shockwave ripple on click
    workspace.addEventListener('click', (e) => {
      if (currentMode === 'off') return;
      // Ignore click if clicking interactive buttons or textarea directly
      if (e.target.closest('button, input, select, textarea, a, .session-card')) return;

      const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      ripples.push({
        x: clickX,
        y: clickY,
        r: 4,
        maxR: 190,
        alpha: 0.65,
        speed: 5.5
      });
    });

    // Pause rendering when document is hidden (switching tabs saves 100% CPU)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stop();
      } else if (currentMode !== 'off') {
        start();
      }
    });
  }

  // --------------------------------------------------------------------------
  // Animation Loop
  // --------------------------------------------------------------------------
  let lastTime = 0;
  let meteorTimer = 0;

  function render(time) {
    if (!isRunning) return;

    const dt = Math.min((time - (lastTime || time)) / 1000, 0.1);
    lastTime = time;

    // Smooth mouse damping
    mouse.x += (mouse.targetX - mouse.x) * 0.055;
    mouse.y += (mouse.targetY - mouse.y) * 0.055;

    ctx.clearRect(0, 0, width, height);

    // 1. Draw Nebula Glows (in Full mode)
    if (currentMode === 'full') {
      drawNebulae(time);
    }

    // 2. Draw Planetary System (in Full mode)
    if (currentMode === 'full') {
      drawPlanets(time);
    }

    // 3. Draw & Update Shockwaves
    updateAndDrawRipples();

    // 4. Draw & Update Starfield
    drawStars(time);

    // 5. Draw & Update Cursor Particles
    updateAndDrawCursorParticles();

    // 6. Draw & Spawn Meteors
    if (currentMode === 'full') {
      updateAndDrawMeteors(dt);
    }

    animId = requestAnimationFrame(render);
  }

  function start() {
    if (isRunning) return;
    isRunning = true;
    lastTime = performance.now();
    animId = requestAnimationFrame(render);
  }

  function stop() {
    isRunning = false;
    if (animId) {
      cancelAnimationFrame(animId);
      animId = null;
    }
    if (ctx && canvas) {
      ctx.clearRect(0, 0, width, height);
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Nebula Dust
  // --------------------------------------------------------------------------
  function drawNebulae(time) {
    nebulae.forEach(neb => {
      neb.pulse += 0.008;
      const pulseScale = 1 + Math.sin(neb.pulse) * 0.08;
      const cx = neb.relX * width + (mouse.x - width * 0.5) * 0.02;
      const cy = neb.relY * height + (mouse.y - height * 0.5) * 0.02;
      const r = neb.radius * pulseScale;

      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, neb.color);
      grad.addColorStop(0.6, neb.color.replace(/[\d\.]+\)$/, '0.015)'));
      grad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // --------------------------------------------------------------------------
  // Drawing: Planets & 3D Ring System
  // --------------------------------------------------------------------------
  function drawPlanets(time) {
    // Subtle breathing float for Cronus
    planet1.driftPhase += 0.005;
    planet1.rot += 0.0008;

    // Parallax response
    const p1X = planet1.relX * width + (mouse.x - width * 0.5) * 0.025;
    const p1Y = planet1.relY * height + (mouse.y - height * 0.5) * 0.025 + Math.sin(planet1.driftPhase) * 4;
    const r1 = planet1.radius;

    // ------------------------------------
    // PLANET 1: BACK HALF OF RINGS (Behind Planet)
    // ------------------------------------
    ctx.save();
    ctx.translate(p1X, p1Y);
    ctx.rotate(planet1.ringAngle);

    // Draw back half of rings (-PI to 0)
    drawRingsHalf(true, r1);
    ctx.restore();

    // ------------------------------------
    // PLANET 1: PLANET BODY
    // ------------------------------------
    ctx.save();
    // Atmospheric Outer Rim Glow
    const rimGlow = ctx.createRadialGradient(p1X - r1 * 0.35, p1Y - r1 * 0.35, r1 * 0.8, p1X, p1Y, r1 * 1.35);
    rimGlow.addColorStop(0, 'rgba(218, 119, 86, 0.25)');
    rimGlow.addColorStop(0.7, 'rgba(218, 119, 86, 0.06)');
    rimGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rimGlow;
    ctx.beginPath();
    ctx.arc(p1X, p1Y, r1 * 1.35, 0, Math.PI * 2);
    ctx.fill();

    // Planet Sphere Clipping & Texture
    ctx.beginPath();
    ctx.arc(p1X, p1Y, r1, 0, Math.PI * 2);
    ctx.clip();

    // Base Spherical Shading (Sun direction upper-left)
    const sphereGrad = ctx.createRadialGradient(
      p1X - r1 * 0.4, p1Y - r1 * 0.4, r1 * 0.1,
      p1X, p1Y, r1
    );
    sphereGrad.addColorStop(0, '#f97316');       // Warm Highlight
    sphereGrad.addColorStop(0.25, '#c2410c');    // Midtone Amber
    sphereGrad.addColorStop(0.65, '#431407');    // Shadow Tone
    sphereGrad.addColorStop(1, '#0c0a09');       // Dark Void Edge
    ctx.fillStyle = sphereGrad;
    ctx.fill();

    // Atmospheric Surface Bands
    ctx.save();
    ctx.translate(p1X, p1Y);
    ctx.rotate(planet1.ringAngle);
    ctx.globalCompositeOperation = 'overlay';
    const bandGrad = ctx.createLinearGradient(0, -r1, 0, r1);
    bandGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.15)');
    bandGrad.addColorStop(0.2, 'rgba(0, 0, 0, 0.3)');
    bandGrad.addColorStop(0.35, 'rgba(255, 220, 180, 0.25)');
    bandGrad.addColorStop(0.5, 'rgba(0, 0, 0, 0.4)');
    bandGrad.addColorStop(0.7, 'rgba(255, 200, 150, 0.18)');
    bandGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.5)');
    ctx.fillStyle = bandGrad;
    ctx.fillRect(-r1, -r1, r1 * 2, r1 * 2);
    ctx.restore();

    // Ring Shadow cast ON the planet surface
    ctx.save();
    ctx.translate(p1X, p1Y);
    ctx.rotate(planet1.ringAngle);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(-r1, -r1 * 0.18, r1 * 2, r1 * 0.22);
    ctx.restore();

    ctx.restore(); // end planet body clip

    // ------------------------------------
    // PLANET 1: FRONT HALF OF RINGS (In Front of Planet)
    // ------------------------------------
    ctx.save();
    ctx.translate(p1X, p1Y);
    ctx.rotate(planet1.ringAngle);
    drawRingsHalf(false, r1);
    ctx.restore();

    // ------------------------------------
    // PLANET 2: ORBITING MOON ("Selene")
    // ------------------------------------
    planet2.orbitAngle += planet2.orbitSpeed;
    const moonX = p1X + Math.cos(planet2.orbitAngle) * planet2.orbitRadiusX;
    const moonY = p1Y + Math.sin(planet2.orbitAngle) * planet2.orbitRadiusY;

    // Atmospheric halo
    const moonGlow = ctx.createRadialGradient(moonX, moonY, 0, moonX, moonY, planet2.radius * 2.5);
    moonGlow.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
    moonGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = moonGlow;
    ctx.beginPath();
    ctx.arc(moonX, moonY, planet2.radius * 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Moon body
    const moonGrad = ctx.createRadialGradient(
      moonX - planet2.radius * 0.35, moonY - planet2.radius * 0.35, 1,
      moonX, moonY, planet2.radius
    );
    moonGrad.addColorStop(0, '#e0f2fe');
    moonGrad.addColorStop(0.5, '#38bdf8');
    moonGrad.addColorStop(1, '#0c4a6e');
    ctx.fillStyle = moonGrad;
    ctx.beginPath();
    ctx.arc(moonX, moonY, planet2.radius, 0, Math.PI * 2);
    ctx.fill();

    // ------------------------------------
    // PLANET 3: DISTANT DWARF ("Ares")
    // ------------------------------------
    planet3.driftPhase += 0.003;
    const p3X = planet3.relX * width + (mouse.x - width * 0.5) * 0.012;
    const p3Y = planet3.relY * height + (mouse.y - height * 0.5) * 0.012 + Math.cos(planet3.driftPhase) * 3;
    const r3 = planet3.radius;

    const p3Grad = ctx.createRadialGradient(p3X - r3 * 0.3, p3Y - r3 * 0.3, 1, p3X, p3Y, r3);
    p3Grad.addColorStop(0, '#fdba74');
    p3Grad.addColorStop(0.5, '#da7756');
    p3Grad.addColorStop(1, '#431407');
    ctx.fillStyle = p3Grad;
    ctx.beginPath();
    ctx.arc(p3X, p3Y, r3, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawRingsHalf(isBackHalf, planetRadius) {
    // Rings are an ellipse in local coordinate space
    const innerA = planet1.ringInner;
    const innerB = innerA * 0.28;
    const outerA = planet1.ringOuter;
    const outerB = outerA * 0.28;

    ctx.save();
    ctx.beginPath();
    if (isBackHalf) {
      // Top half of ellipse (behind planet): angle from PI to 0
      ctx.ellipse(0, 0, outerA, outerB, 0, Math.PI, 0, false);
      ctx.ellipse(0, 0, innerA, innerB, 0, 0, Math.PI, true);
    } else {
      // Bottom half of ellipse (front of planet): angle from 0 to PI
      ctx.ellipse(0, 0, outerA, outerB, 0, 0, Math.PI, false);
      ctx.ellipse(0, 0, innerA, innerB, 0, Math.PI, 0, true);
    }
    ctx.closePath();
    ctx.clip();

    // Ring Texture Gradient
    const ringGrad = ctx.createLinearGradient(-outerA, 0, outerA, 0);
    ringGrad.addColorStop(0.0, 'rgba(218, 119, 86, 0.0)');
    ringGrad.addColorStop(0.2, 'rgba(254, 215, 170, 0.45)');
    ringGrad.addColorStop(0.48, 'rgba(218, 119, 86, 0.65)'); // Main Ring
    ringGrad.addColorStop(0.54, 'rgba(0, 0, 0, 0.85)');      // Cassini Division Gap!
    ringGrad.addColorStop(0.58, 'rgba(251, 146, 60, 0.55)'); // Outer Ring
    ringGrad.addColorStop(0.85, 'rgba(218, 119, 86, 0.35)');
    ringGrad.addColorStop(1.0, 'rgba(218, 119, 86, 0.0)');

    ctx.fillStyle = ringGrad;
    ctx.fillRect(-outerA, -outerB, outerA * 2, outerB * 2);

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Drawing: Starfield & Gravity Deflection
  // --------------------------------------------------------------------------
  function drawStars(time) {
    const mouseShiftX = (mouse.x - width * 0.5);
    const mouseShiftY = (mouse.y - height * 0.5);

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];

      // Parallax shift based on depth plane
      const parallaxFactor = s.depth * 0.015;
      const targetX = s.baseX + mouseShiftX * parallaxFactor;
      const targetY = s.baseY + mouseShiftY * parallaxFactor;

      // Gravitational warp towards/around cursor
      const distToMouse = Math.hypot(mouse.x - (targetX + s.dx), mouse.y - (targetY + s.dy));
      const gravityRadius = 140;

      if (distToMouse < gravityRadius && mouse.isHovered) {
        const pull = (1 - distToMouse / gravityRadius) * 14;
        const angle = Math.atan2(mouse.y - (targetY + s.dy), mouse.x - (targetX + s.dx));
        s.vx += Math.cos(angle) * pull * 0.06;
        s.vy += Math.sin(angle) * pull * 0.06;
      }

      // Spring damping back to equilibrium
      s.vx *= 0.86;
      s.vy *= 0.86;
      s.dx += s.vx;
      s.dy += s.vy;
      s.dx *= 0.94;
      s.dy *= 0.94;

      const currentX = targetX + s.dx;
      const currentY = targetY + s.dy;

      // Twinkle calculation
      const twinkle = Math.sin(time * s.twinkleSpeed + s.twinklePhase);
      const alpha = Math.max(0.12, Math.min(1.0, s.baseAlpha + twinkle * 0.35));

      // Draw star dot
      ctx.fillStyle = `${s.palette} ${alpha})`;
      ctx.beginPath();
      ctx.arc(currentX, currentY, s.r, 0, Math.PI * 2);
      ctx.fill();

      // Cross flare for prominent foreground stars
      if (s.hasFlare && alpha > 0.65) {
        const flareLen = s.r * (3.5 + twinkle * 1.5);
        ctx.strokeStyle = `${s.palette} ${alpha * 0.45})`;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        // Horizontal spike
        ctx.moveTo(currentX - flareLen, currentY);
        ctx.lineTo(currentX + flareLen, currentY);
        // Vertical spike
        ctx.moveTo(currentX, currentY - flareLen);
        ctx.lineTo(currentX, currentY + flareLen);
        ctx.stroke();
      }
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Shockwaves on Click
  // --------------------------------------------------------------------------
  function updateAndDrawRipples() {
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rip = ripples[i];
      rip.r += rip.speed;
      rip.alpha -= 0.016;

      if (rip.alpha <= 0 || rip.r >= rip.maxR) {
        ripples.splice(i, 1);
        continue;
      }

      // Displace nearby stars along wave front
      stars.forEach(s => {
        const dist = Math.hypot((s.baseX + s.dx) - rip.x, (s.baseY + s.dy) - rip.y);
        const waveDist = Math.abs(dist - rip.r);
        if (waveDist < 25) {
          const push = (1 - waveDist / 25) * 8 * rip.alpha;
          const angle = Math.atan2((s.baseY + s.dy) - rip.y, (s.baseX + s.dx) - rip.x);
          s.vx += Math.cos(angle) * push;
          s.vy += Math.sin(angle) * push;
        }
      });

      // Draw shockwave ring
      ctx.strokeStyle = `rgba(218, 119, 86, ${rip.alpha * 0.4})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(rip.x, rip.y, rip.r, 0, Math.PI * 2);
      ctx.stroke();

      // Secondary subtle blue wave
      ctx.strokeStyle = `rgba(56, 189, 248, ${rip.alpha * 0.25})`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.arc(rip.x, rip.y, Math.max(0, rip.r - 8), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Stardust Trails from Cursor
  // --------------------------------------------------------------------------
  function updateAndDrawCursorParticles() {
    for (let i = cursorParticles.length - 1; i >= 0; i--) {
      const p = cursorParticles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.life -= p.decay;

      if (p.life <= 0) {
        cursorParticles.splice(i, 1);
        continue;
      }

      ctx.fillStyle = p.color;
      ctx.globalAlpha = p.life * 0.65;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * p.life, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1.0;
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Shooting Stars (Meteors)
  // --------------------------------------------------------------------------
  function updateAndDrawMeteors(dt) {
    meteorTimer += dt;
    // Spawn meteor every 5-9 seconds
    if (meteorTimer > 5.5 && Math.random() < 0.035) {
      meteorTimer = 0;
      const startX = Math.random() * width * 0.8;
      const startY = Math.random() * height * 0.35;
      const angle = (Math.PI / 4) + (Math.random() - 0.5) * 0.35; // ~45 deg downward
      const speed = Math.random() * 550 + 650;
      const length = Math.random() * 90 + 90;

      meteors.push({
        x: startX,
        y: startY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        len: length,
        life: 1.0,
        decay: Math.random() * 0.8 + 0.9 // Lifespan in seconds
      });
    }

    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.life -= dt * m.decay;

      if (m.life <= 0 || m.x > width + 100 || m.y > height + 100) {
        meteors.splice(i, 1);
        continue;
      }

      // Draw meteor trail
      const tailX = m.x - (m.vx / Math.hypot(m.vx, m.vy)) * m.len;
      const tailY = m.y - (m.vy / Math.hypot(m.vx, m.vy)) * m.len;

      const grad = ctx.createLinearGradient(tailX, tailY, m.x, m.y);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      grad.addColorStop(0.7, 'rgba(56, 189, 248, 0.45)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0.95)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6 * m.life;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();

      // Glowing head spark
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(m.x, m.y, 2.2 * m.life, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // --------------------------------------------------------------------------
  // Public Control API
  // --------------------------------------------------------------------------
  function setMode(mode) {
    currentMode = mode;
    localStorage.setItem('claude-web-cosmic-mode', mode);

    if (canvas) {
      if (mode === 'off') {
        canvas.style.opacity = '0';
        setTimeout(() => {
          if (currentMode === 'off') stop();
        }, 300);
      } else {
        canvas.style.opacity = '1';
        if (!isRunning) start();
      }
    }
  }

  function cycleMode() {
    const modes = ['full', 'stars', 'off'];
    const idx = modes.indexOf(currentMode);
    const nextMode = modes[(idx + 1) % modes.length];
    setMode(nextMode);
    return nextMode;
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

  // Expose Global API
  window.CosmicWallpaper = {
    init,
    start,
    stop,
    setMode,
    cycleMode,
    getMode
  };

  // Auto-init on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
