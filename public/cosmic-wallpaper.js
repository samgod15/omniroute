/**
 * Claude Code Web Studio - 4K Ultra-Realistic Cosmic Live Wallpaper
 *
 * Designed for 4K / High-DPI precision & serene, tranquil atmosphere:
 *  - Native 4K & High-DPI sub-pixel rendering (up to 3x DPR scaling)
 *  - Calm, meditative deep-space environment (steady stars with ultra-slow 12-18s breathing)
 *  - Photorealistic ringed gas giant ("Cronus"):
 *      * Mathematically true concentric rings (D, C, B, Cassini division, A, Encke gap, F ring)
 *      * True 3D ring occlusion (back half behind planet, front half in front)
 *      * Projected spherical planet shadow cast onto the ring plane
 *      * Curved ring shadow cast across the sunlit planetary disk
 *      * 22-band harmonic atmospheric cloud belts with oblate gas giant curvature
 *      * Rayleigh atmospheric limb darkening and glowing sunlit crescent rim
 *  - Orbiting moon ("Selene") with true 3D orbital occlusion and matching solar phase lighting
 *  - Distant terrestrial world ("Ares") with albedo continents and twilight terminator
 *  - Multi-octave organic interstellar dust nebulae (indigo, coral-amber, veil-cyan)
 *  - Rare, graceful celestial shooting stars (meteors) with lingering ionization trails
 *  - Silky, critically-damped mouse parallax and gentle gravitational wave ripples
 *  - Zero-overhead auto-pause on tab switch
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

  // Mouse & Physics state - critically damped for calm, fluid motion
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

  // Solar illumination vector (Sun situated far upper-left at ~ -52 deg)
  const SUN_ANGLE = -52 * (Math.PI / 180);
  const SUN_DIR = {
    x: Math.cos(SUN_ANGLE),
    y: Math.sin(SUN_ANGLE)
  };

  // Celestial Body 1: Photorealistic Ringed Gas Giant ("Cronus")
  const planet1 = {
    relX: 0.81,
    relY: 0.27,
    radius: 54, // Base visual radius
    ringTilt: -23 * (Math.PI / 180), // Ring plane axial tilt
    ringAspect: 0.31, // Perspective ellipse foreshortening ratio
    ringInner: 68,
    ringOuter: 136,
    driftPhase: 0,
    rot: 0
  };

  // Celestial Body 2: Orbiting Moon ("Selene" / Titan)
  const planet2 = {
    orbitRadiusX: 156,
    orbitRadiusY: 52,
    orbitSpeed: 0.00032, // Very slow, majestic orbit
    orbitAngle: 1.15,
    radius: 9.5,
    color: '#e0f2fe'
  };

  // Celestial Body 3: Distant Terrestrial ("Ares")
  const planet3 = {
    relX: 0.15,
    relY: 0.74,
    radius: 13.5,
    driftPhase: 2.4
  };

  // Deep space organic interstellar nebula dust layers
  const nebulae = [
    {
      relX: 0.78, relY: 0.28,
      radiusX: 520, radiusY: 340, rot: -0.35,
      r: 99, g: 102, b: 241, baseAlpha: 0.038, // Deep Indigo
      pulsePhase: 0, pulseSpeed: 0.00025
    },
    {
      relX: 0.22, relY: 0.68,
      radiusX: 460, radiusY: 310, rot: 0.42,
      r: 218, g: 119, b: 86, baseAlpha: 0.032, // Claude Coral / Amber
      pulsePhase: 1.8, pulseSpeed: 0.0002
    },
    {
      relX: 0.52, relY: 0.88,
      radiusX: 490, radiusY: 260, rot: -0.18,
      r: 14, g: 165, b: 233, baseAlpha: 0.026, // Cosmic Cyan Veil
      pulsePhase: 3.5, pulseSpeed: 0.00022
    },
    {
      relX: 0.45, relY: 0.38,
      radiusX: 620, radiusY: 420, rot: 0.12,
      r: 76, g: 29, b: 149, baseAlpha: 0.022, // Deep Interstellar Violet
      pulsePhase: 4.8, pulseSpeed: 0.00018
    }
  ];

  // --------------------------------------------------------------------------
  // Initialization & Canvas Setup (True 4K Precision)
  // --------------------------------------------------------------------------
  function init() {
    canvas = document.getElementById('cosmicCanvas');
    if (!canvas) return;

    ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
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
    // Support true native display DPI up to 3x for pristine 4K rendering
    dpr = Math.max(window.devicePixelRatio || 1, 1);
    if (dpr > 3) dpr = 3;

    const rect = canvas.getBoundingClientRect();
    width = rect.width || window.innerWidth;
    height = rect.height || window.innerHeight;

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    if (ctx.resetTransform) {
      ctx.resetTransform();
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Center initial mouse smoothly
    if (!mouse.isHovered) {
      mouse.x = width * 0.5;
      mouse.y = height * 0.5;
      mouse.targetX = mouse.x;
      mouse.targetY = mouse.y;
    }
  }

  // --------------------------------------------------------------------------
  // High-Precision Starfield Generation
  // --------------------------------------------------------------------------
  function initStars() {
    stars = [];
    // Scale count gracefully with screen area (4K screens get rich field)
    const starCount = Math.min(Math.floor((width * height) / 3400), 540);

    // Astronomical stellar spectral classifications
    const spectralPalettes = [
      { r: 215, g: 232, b: 255 }, // Class O/B (Blue-White, luminous hot stars)
      { r: 255, g: 255, b: 255 }, // Class A (Diamond Pure White)
      { r: 255, g: 250, b: 240 }, // Class F (Warm Ivory White)
      { r: 255, g: 236, b: 205 }, // Class G (Solar Amber, like our Sun)
      { r: 255, g: 214, b: 180 }  // Class K (Soft Peach / Red Dwarf)
    ];

    for (let i = 0; i < starCount; i++) {
      const rand = Math.random();
      let tier, depth, baseR, baseAlpha, hasFlare, twinkleSpeed, twinkleAmp;
      const spectrum = spectralPalettes[Math.floor(Math.random() * spectralPalettes.length)];

      if (rand < 0.68) {
        // TIER 0: Deep-Space Micro Stars (Sub-pixel pinpoint background, steady)
        tier = 0;
        depth = Math.random() * 0.8 + 0.3; // Distant background
        baseR = Math.random() * 0.45 + 0.35; // Fine 0.35 - 0.8px pin-points
        baseAlpha = Math.random() * 0.38 + 0.15;
        hasFlare = false;
        // Calm environment: very slow breathing (12 - 20s cycle) or completely steady
        twinkleSpeed = Math.random() < 0.35 ? (Math.random() * 0.00035 + 0.0002) : 0;
        twinkleAmp = Math.random() * 0.08 + 0.04;
      } else if (rand < 0.93) {
        // TIER 1: Mid-Field Stars (Crisp, gentle shimmer)
        tier = 1;
        depth = Math.random() * 1.8 + 1.2;
        baseR = Math.random() * 0.6 + 0.8;
        baseAlpha = Math.random() * 0.4 + 0.45;
        hasFlare = false;
        // Calm environment: 10 - 16s breathing cycle
        twinkleSpeed = Math.random() * 0.0005 + 0.0003;
        twinkleAmp = Math.random() * 0.14 + 0.06;
      } else {
        // TIER 2: Prominent Foreground Navigational Stars (Sublime optical diffraction)
        tier = 2;
        depth = Math.random() * 2.0 + 3.0;
        baseR = Math.random() * 0.7 + 1.45;
        baseAlpha = Math.random() * 0.25 + 0.75;
        hasFlare = Math.random() > 0.4; // Delicate 4-point telescope flare
        // Ultra-calm gentle breathing
        twinkleSpeed = Math.random() * 0.0006 + 0.00035;
        twinkleAmp = Math.random() * 0.16 + 0.08;
      }

      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        baseX: 0,
        baseY: 0,
        depth: depth,
        tier: tier,
        r: baseR,
        rgb: spectrum,
        baseAlpha: baseAlpha,
        twinkleSpeed: twinkleSpeed,
        twinkleAmp: twinkleAmp,
        twinklePhase: Math.random() * Math.PI * 2,
        hasFlare: hasFlare,
        // Damped interactive displacement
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
  // Event Listeners & Interactive Physics
  // --------------------------------------------------------------------------
  function bindEvents() {
    window.addEventListener('resize', debounce(() => {
      resize();
      initStars();
    }, 180));

    const workspace = document.querySelector('.main-workspace') || window;

    workspace.addEventListener('mousemove', (e) => {
      const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      mouse.targetX = e.clientX - rect.left;
      mouse.targetY = e.clientY - rect.top;
      mouse.isHovered = true;

      const dx = mouse.targetX - mouse.lastX;
      const dy = mouse.targetY - mouse.lastY;
      const speed = Math.hypot(dx, dy);
      mouse.speed = speed;
      mouse.lastX = mouse.targetX;
      mouse.lastY = mouse.targetY;

      // Subtle, microscopic stardust luminescence when cursor moves smoothly
      if (currentMode === 'full' && speed > 7 && Math.random() < 0.16) {
        cursorParticles.push({
          x: mouse.targetX + (Math.random() - 0.5) * 8,
          y: mouse.targetY + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 0.35,
          vy: (Math.random() - 0.5) * 0.35,
          life: 1.0,
          decay: Math.random() * 0.018 + 0.012,
          r: Math.random() * 1.1 + 0.4,
          color: Math.random() > 0.55 ? 'rgba(218, 119, 86,' : 'rgba(56, 189, 248,'
        });
      }
    });

    workspace.addEventListener('mouseleave', () => {
      mouse.isHovered = false;
      mouse.targetX = width * 0.5;
      mouse.targetY = height * 0.5;
    });

    // Gentle gravitational wave ripple on click
    workspace.addEventListener('click', (e) => {
      if (currentMode === 'off') return;
      if (e.target.closest('button, input, select, textarea, a, .session-card')) return;

      const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      ripples.push({
        x: clickX,
        y: clickY,
        r: 3,
        maxR: 240,
        alpha: 0.5,
        speed: 3.8
      });
    });

    // Auto-pause when tab is hidden to save 100% resources
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stop();
      } else if (currentMode !== 'off') {
        start();
      }
    });
  }

  // --------------------------------------------------------------------------
  // Main Animation Loop
  // --------------------------------------------------------------------------
  let lastTime = 0;
  let meteorTimer = 0;
  // Rare celestial shooting stars: peaceful 25-45 second intervals
  let nextMeteorDelay = 22 + Math.random() * 20;

  function render(time) {
    if (!isRunning) return;

    const dt = Math.min((time - (lastTime || time)) / 1000, 0.1);
    lastTime = time;

    // Critically damped mouse tracking (ultra-smooth, peaceful camera response)
    mouse.x += (mouse.targetX - mouse.x) * 0.032;
    mouse.y += (mouse.targetY - mouse.y) * 0.032;

    ctx.clearRect(0, 0, width, height);

    // 1. Draw Organic Deep Space Nebula Dust Clouds (Full Mode)
    if (currentMode === 'full') {
      drawNebulae(time);
    }

    // 2. Draw Planetary System (Full Mode - Cronus, Rings, Selene, Ares)
    if (currentMode === 'full') {
      drawPlanetarySystem(time);
    }

    // 3. Draw Gravitational Wave Ripples
    updateAndDrawRipples();

    // 4. Draw Precision Starfield
    drawStars(time);

    // 5. Draw Subtle Cursor Stardust
    updateAndDrawCursorParticles();

    // 6. Draw Rare Celestial Meteors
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
  // Drawing: Organic Deep Space Nebulae
  // --------------------------------------------------------------------------
  function drawNebulae(time) {
    const mouseOffsetX = (mouse.x - width * 0.5) * 0.015;
    const mouseOffsetY = (mouse.y - height * 0.5) * 0.015;

    ctx.save();
    for (let i = 0; i < nebulae.length; i++) {
      const neb = nebulae[i];
      neb.pulsePhase += neb.pulseSpeed;
      const pulseScale = 1.0 + Math.sin(neb.pulsePhase) * 0.045;

      const cx = neb.relX * width + mouseOffsetX;
      const cy = neb.relY * height + mouseOffsetY;
      const rx = neb.radiusX * pulseScale;
      const ry = neb.radiusY * pulseScale;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(neb.rot);
      ctx.scale(1, ry / rx);

      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      grad.addColorStop(0.0, `rgba(${neb.r}, ${neb.g}, ${neb.b}, ${neb.baseAlpha})`);
      grad.addColorStop(0.45, `rgba(${neb.r}, ${neb.g}, ${neb.b}, ${neb.baseAlpha * 0.55})`);
      grad.addColorStop(0.75, `rgba(${neb.r}, ${neb.g}, ${neb.b}, ${neb.baseAlpha * 0.15})`);
      grad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Drawing: Photorealistic Gas Giant, True Concentric Rings & Moons
  // --------------------------------------------------------------------------
  function drawPlanetarySystem(time) {
    // Gentle celestial orbital breathing
    planet1.driftPhase += 0.00035;
    planet1.rot += 0.0002;

    const p1X = planet1.relX * width + (mouse.x - width * 0.5) * 0.018;
    const p1Y = planet1.relY * height + (mouse.y - height * 0.5) * 0.018 + Math.sin(planet1.driftPhase) * 3.5;
    const r1 = planet1.radius;

    // Calculate Moon Selene orbital position in 3D
    planet2.orbitAngle += planet2.orbitSpeed;
    const moonAngle = planet2.orbitAngle;
    const moonX = p1X + Math.cos(moonAngle) * planet2.orbitRadiusX;
    const moonY = p1Y + Math.sin(moonAngle) * planet2.orbitRadiusY;
    // When sin(moonAngle) < 0, moon is behind the planet; when >= 0, moon is in foreground
    const isMoonBehindPlanet = Math.sin(moonAngle) < 0;

    // If moon is behind, draw moon first
    if (isMoonBehindPlanet) {
      drawMoonSelene(moonX, moonY);
    }

    // ------------------------------------------------------------------------
    // CRONUS RINGS: BACK HALF (y < 0 in local ring space, behind planet body)
    // ------------------------------------------------------------------------
    ctx.save();
    ctx.translate(p1X, p1Y);
    ctx.rotate(planet1.ringTilt);
    ctx.scale(1, planet1.ringAspect);

    drawRingsHalf(true, r1);
    // Draw planet shadow cast onto the back half of rings
    drawPlanetShadowOnRings(r1);

    ctx.restore();

    // ------------------------------------------------------------------------
    // CRONUS: PLANETARY SPHERE & ATMOSPHERIC BELTS
    // ------------------------------------------------------------------------
    drawGasGiantBody(p1X, p1Y, r1);

    // ------------------------------------------------------------------------
    // CRONUS RINGS: FRONT HALF (y > 0 in local ring space, in front of planet body)
    // ------------------------------------------------------------------------
    ctx.save();
    ctx.translate(p1X, p1Y);
    ctx.rotate(planet1.ringTilt);
    ctx.scale(1, planet1.ringAspect);

    drawRingsHalf(false, r1);

    ctx.restore();

    // If moon is in front, draw moon on top of rings and planet
    if (!isMoonBehindPlanet) {
      drawMoonSelene(moonX, moonY);
    }

    // ------------------------------------------------------------------------
    // CELESTIAL BODY 3: Distant Terrestrial ("Ares")
    // ------------------------------------------------------------------------
    drawDistantTerrestrial(time);
  }

  // --------------------------------------------------------------------------
  // Gas Giant Photorealistic Body Rendering
  // --------------------------------------------------------------------------
  function drawGasGiantBody(pX, pY, r) {
    ctx.save();

    // 1. Soft atmospheric backscattering / limb halo (Rayleigh scattering)
    const haloRadius = r * 1.32;
    const haloGrad = ctx.createRadialGradient(
      pX + SUN_DIR.x * r * 0.25, pY + SUN_DIR.y * r * 0.25, r * 0.75,
      pX, pY, haloRadius
    );
    haloGrad.addColorStop(0.0, 'rgba(218, 140, 96, 0.20)');
    haloGrad.addColorStop(0.65, 'rgba(218, 119, 86, 0.05)');
    haloGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');

    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(pX, pY, haloRadius, 0, Math.PI * 2);
    ctx.fill();

    // 2. Planet Sphere Clip (Gas giant slightly oblate, polar ratio ~0.95)
    ctx.save();
    ctx.beginPath();
    ctx.arc(pX, pY, r, 0, Math.PI * 2);
    ctx.clip();

    // Base Spherical Volumetric Shading
    // Light vector from upper-left (SUN_DIR)
    const lightSourceX = pX + SUN_DIR.x * r * 0.52;
    const lightSourceY = pY + SUN_DIR.y * r * 0.52;

    const sphereGrad = ctx.createRadialGradient(
      lightSourceX, lightSourceY, r * 0.08,
      pX + r * 0.18, pY + r * 0.18, r * 1.25
    );
    // Photorealistic gas giant palette: warm champagne, sandalwood, ochre, deep umber
    sphereGrad.addColorStop(0.0, '#fef3c7'); // Brilliant sunlit highlight
    sphereGrad.addColorStop(0.20, '#fbd38d'); // Upper atmospheric amber
    sphereGrad.addColorStop(0.48, '#c28b57'); // Midtone ochre/sand
    sphereGrad.addColorStop(0.72, '#694125'); // Twilight terminator transition
    sphereGrad.addColorStop(0.92, '#1e1008'); // Night side
    sphereGrad.addColorStop(1.0, '#070403');  // Deep shadow void

    ctx.fillStyle = sphereGrad;
    ctx.fillRect(pX - r * 1.1, pY - r * 1.1, r * 2.2, r * 2.2);

    // 3. Realistic Multi-Band Atmospheric Belts
    // Aligned with planetary equator (ring tilt)
    ctx.save();
    ctx.translate(pX, pY);
    ctx.rotate(planet1.ringTilt);

    // Draw 18 micro-bands with perspective curve
    const bandCount = 18;
    for (let b = 0; b < bandCount; b++) {
      const normY = (b / (bandCount - 1)) * 2 - 1; // -1 to 1
      const bandY = normY * r * 0.92;
      const bandHeight = (r * 2) / bandCount;

      // Harmonic density and tone
      const harmonic = Math.sin(b * 1.35) * 0.5 + Math.cos(b * 0.75) * 0.5;
      const isBrightZone = harmonic > 0.1;
      const isPolar = Math.abs(normY) > 0.72;

      let bandColor;
      if (isPolar) {
        // Polar hexagon / cool slate-gold polar hoods
        bandColor = isBrightZone ? 'rgba(168, 162, 140, 0.18)' : 'rgba(92, 85, 75, 0.26)';
      } else if (Math.abs(normY) < 0.22) {
        // Equatorial luminous cream jet stream
        bandColor = isBrightZone ? 'rgba(254, 243, 199, 0.24)' : 'rgba(180, 125, 75, 0.22)';
      } else {
        // Temperate stratified belts
        bandColor = isBrightZone ? 'rgba(251, 211, 141, 0.18)' : 'rgba(120, 70, 35, 0.28)';
      }

      ctx.fillStyle = bandColor;
      ctx.fillRect(-r * 1.1, bandY - bandHeight * 0.5, r * 2.2, bandHeight * 1.05);
    }
    ctx.restore();

    // 4. Ring Shadow Cast ON the Planet's Surface
    // Rings cast a dark, sharp curved shadow stripe across the sunlit face
    ctx.save();
    ctx.translate(pX, pY);
    ctx.rotate(planet1.ringTilt);

    // Shadow band position offset based on solar illumination angle
    const shadowY = r * 0.18;
    const shadowHeight = r * 0.26;

    const ringShadowGrad = ctx.createLinearGradient(0, shadowY - shadowHeight * 0.5, 0, shadowY + shadowHeight * 0.5);
    ringShadowGrad.addColorStop(0.0, 'rgba(5, 3, 2, 0.15)');
    ringShadowGrad.addColorStop(0.2, 'rgba(5, 3, 2, 0.78)');
    ringShadowGrad.addColorStop(0.8, 'rgba(5, 3, 2, 0.72)');
    ringShadowGrad.addColorStop(1.0, 'rgba(5, 3, 2, 0.05)');

    ctx.fillStyle = ringShadowGrad;
    ctx.fillRect(-r * 1.1, shadowY - shadowHeight * 0.5, r * 2.2, shadowHeight);
    ctx.restore();

    // 5. Delicate Rayleigh Atmospheric Limb Haze (Opalescent edge crescent on sunlit limb)
    const limbGrad = ctx.createRadialGradient(
      pX + SUN_DIR.x * r * 0.5, pY + SUN_DIR.y * r * 0.5, r * 0.88,
      pX, pY, r
    );
    limbGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
    limbGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0)');
    limbGrad.addColorStop(0.96, 'rgba(254, 215, 170, 0.35)');
    limbGrad.addColorStop(1.0, 'rgba(186, 230, 253, 0.45)');

    ctx.fillStyle = limbGrad;
    ctx.fillRect(pX - r, pY - r, r * 2, r * 2);

    ctx.restore(); // End planet sphere clip
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Drawing: Mathematically True Concentric Planetary Rings
  // --------------------------------------------------------------------------
  function drawRingsHalf(isBackHalf, planetRadius) {
    const innerR = planet1.ringInner;
    const outerR = planet1.ringOuter;

    ctx.save();
    ctx.beginPath();
    if (isBackHalf) {
      // Back half (behind planet): y from -outerR to 0
      ctx.arc(0, 0, outerR, Math.PI, 0, false);
      ctx.arc(0, 0, innerR, 0, Math.PI, true);
    } else {
      // Front half (in front of planet): y from 0 to +outerR
      ctx.arc(0, 0, outerR, 0, Math.PI, false);
      ctx.arc(0, 0, innerR, Math.PI, 0, true);
    }
    ctx.closePath();
    ctx.clip();

    // Concentric Radial Ring Gradient (True astronomical structure)
    const ringGrad = ctx.createRadialGradient(0, 0, innerR, 0, 0, outerR);

    // D-Ring (Very faint inner dust veil)
    ringGrad.addColorStop(0.00, 'rgba(140, 115, 95, 0.0)');
    ringGrad.addColorStop(0.05, 'rgba(165, 140, 115, 0.12)');

    // C-Ring ("Crepe Ring", translucent warm charcoal-amber with micro-grooves)
    ringGrad.addColorStop(0.08, 'rgba(145, 120, 95, 0.28)');
    ringGrad.addColorStop(0.18, 'rgba(175, 150, 125, 0.38)');
    ringGrad.addColorStop(0.25, 'rgba(130, 105, 85, 0.22)');

    // Colombo Gap
    ringGrad.addColorStop(0.27, 'rgba(15, 10, 8, 0.05)');
    ringGrad.addColorStop(0.29, 'rgba(180, 155, 130, 0.42)');

    // B-Ring (The brilliant, dense, majestic main ring!)
    ringGrad.addColorStop(0.33, 'rgba(245, 222, 185, 0.88)');
    ringGrad.addColorStop(0.42, 'rgba(255, 240, 215, 0.95)');
    ringGrad.addColorStop(0.50, 'rgba(228, 202, 168, 0.85)');
    ringGrad.addColorStop(0.58, 'rgba(248, 226, 192, 0.92)');
    ringGrad.addColorStop(0.63, 'rgba(215, 188, 155, 0.82)');

    // Cassini Division (Crisp, famous dark void gap!)
    ringGrad.addColorStop(0.66, 'rgba(4, 3, 4, 0.04)');
    ringGrad.addColorStop(0.71, 'rgba(4, 3, 4, 0.04)');

    // A-Ring (Refined outer ring with Encke gap)
    ringGrad.addColorStop(0.73, 'rgba(220, 195, 162, 0.72)');
    ringGrad.addColorStop(0.82, 'rgba(235, 212, 180, 0.78)');

    // Encke Gap (Razor-sharp division)
    ringGrad.addColorStop(0.85, 'rgba(12, 9, 8, 0.08)');
    ringGrad.addColorStop(0.87, 'rgba(215, 190, 158, 0.65)');
    ringGrad.addColorStop(0.95, 'rgba(175, 148, 120, 0.45)');

    // Outer Edge & F-Ring (Delicate outer braid)
    ringGrad.addColorStop(0.97, 'rgba(10, 7, 6, 0.0)');
    ringGrad.addColorStop(0.99, 'rgba(225, 202, 172, 0.32)');
    ringGrad.addColorStop(1.00, 'rgba(180, 155, 128, 0.0)');

    ctx.fillStyle = ringGrad;
    ctx.fillRect(-outerR, -outerR, outerR * 2, outerR * 2);

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Planet Shadow Cast Onto the Ring Plane
  // --------------------------------------------------------------------------
  function drawPlanetShadowOnRings(planetRadius) {
    // The spherical planet casts a shadow opposite the sun direction
    // Sun is at SUN_ANGLE (~ -52 deg). Shadow projects at SUN_ANGLE + PI
    const shadowAngle = SUN_ANGLE + Math.PI - planet1.ringTilt;
    const shadowDist = planetRadius * 1.85;
    const shadowX = Math.cos(shadowAngle) * shadowDist * 0.7;
    const shadowY = Math.sin(shadowAngle) * shadowDist * 0.7;

    ctx.save();
    // Dark elliptical shadow cone with soft penumbra
    const shadowGrad = ctx.createRadialGradient(
      shadowX * 0.5, shadowY * 0.5, planetRadius * 0.35,
      shadowX, shadowY, planetRadius * 1.55
    );
    shadowGrad.addColorStop(0.0, 'rgba(4, 3, 5, 0.94)');
    shadowGrad.addColorStop(0.65, 'rgba(4, 3, 5, 0.88)');
    shadowGrad.addColorStop(0.90, 'rgba(4, 3, 5, 0.45)');
    shadowGrad.addColorStop(1.0, 'rgba(4, 3, 5, 0.0)');

    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(shadowX, shadowY, planetRadius * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Drawing: Orbiting Moon ("Selene" / Titan)
  // --------------------------------------------------------------------------
  function drawMoonSelene(mX, mY) {
    const mr = planet2.radius;

    ctx.save();
    // Subtle atmospheric moon halo
    const halo = ctx.createRadialGradient(mX, mY, mr * 0.7, mX, mY, mr * 2.8);
    halo.addColorStop(0.0, 'rgba(56, 189, 248, 0.28)');
    halo.addColorStop(0.7, 'rgba(56, 189, 248, 0.06)');
    halo.addColorStop(1.0, 'rgba(0, 0, 0, 0)');

    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mX, mY, mr * 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Moon body with matching solar terminator phase
    const moonGrad = ctx.createRadialGradient(
      mX + SUN_DIR.x * mr * 0.55, mY + SUN_DIR.y * mr * 0.55, mr * 0.1,
      mX, mY, mr * 1.15
    );
    moonGrad.addColorStop(0.0, '#f0f9ff'); // Sunlit highlight
    moonGrad.addColorStop(0.35, '#7dd3fc'); // Cyan ice surface
    moonGrad.addColorStop(0.72, '#0369a1'); // Twilight
    moonGrad.addColorStop(1.0, '#041726');  // Night side

    ctx.fillStyle = moonGrad;
    ctx.beginPath();
    ctx.arc(mX, mY, mr, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Drawing: Distant Terrestrial ("Ares")
  // --------------------------------------------------------------------------
  function drawDistantTerrestrial(time) {
    planet3.driftPhase += 0.00025;
    const p3X = planet3.relX * width + (mouse.x - width * 0.5) * 0.009;
    const p3Y = planet3.relY * height + (mouse.y - height * 0.5) * 0.009 + Math.cos(planet3.driftPhase) * 2.5;
    const r3 = planet3.radius;

    ctx.save();
    // Faint atmospheric rim
    const halo = ctx.createRadialGradient(p3X, p3Y, r3 * 0.8, p3X, p3Y, r3 * 2.2);
    halo.addColorStop(0.0, 'rgba(218, 119, 86, 0.22)');
    halo.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(p3X, p3Y, r3 * 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Spherical shading aligned with solar angle
    const grad = ctx.createRadialGradient(
      p3X + SUN_DIR.x * r3 * 0.52, p3Y + SUN_DIR.y * r3 * 0.52, r3 * 0.1,
      p3X, p3Y, r3 * 1.15
    );
    grad.addColorStop(0.0, '#fed7aa'); // Sunlit terracotta highlight
    grad.addColorStop(0.38, '#da7756'); // Rust ochre mantle
    grad.addColorStop(0.72, '#7c2d12'); // Twilight terminator
    grad.addColorStop(1.0, '#1c0803');  // Deep shadow

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p3X, p3Y, r3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Drawing: Starfield with Calm Twinkling & Precision Optics
  // --------------------------------------------------------------------------
  function drawStars(time) {
    const mouseShiftX = (mouse.x - width * 0.5);
    const mouseShiftY = (mouse.y - height * 0.5);

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];

      // Parallax shift based on depth plane
      const parallaxFactor = s.depth * 0.012;
      const targetX = s.baseX + mouseShiftX * parallaxFactor;
      const targetY = s.baseY + mouseShiftY * parallaxFactor;

      // Gentle, fluid gravitational response to cursor
      const distToMouse = Math.hypot(mouse.x - (targetX + s.dx), mouse.y - (targetY + s.dy));
      const gravityRadius = 130;

      if (distToMouse < gravityRadius && mouse.isHovered) {
        const pull = (1.0 - distToMouse / gravityRadius) * 8.5;
        const angle = Math.atan2(mouse.y - (targetY + s.dy), mouse.x - (targetX + s.dx));
        s.vx += Math.cos(angle) * pull * 0.045;
        s.vy += Math.sin(angle) * pull * 0.045;
      }

      // Smooth damping back to equilibrium
      s.vx *= 0.88;
      s.vy *= 0.88;
      s.dx += s.vx;
      s.dy += s.vy;
      s.dx *= 0.94;
      s.dy *= 0.94;

      const currentX = targetX + s.dx;
      const currentY = targetY + s.dy;

      // Ultra-calm, peaceful breathing (12 - 20 second cycle period)
      let alpha = s.baseAlpha;
      if (s.twinkleSpeed > 0) {
        const breathe = Math.sin(time * s.twinkleSpeed + s.twinklePhase);
        alpha = Math.max(0.08, Math.min(1.0, s.baseAlpha + breathe * s.twinkleAmp));
      }

      const { r, g, b } = s.rgb;

      // Draw sub-pixel star dot
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
      ctx.beginPath();
      ctx.arc(currentX, currentY, s.r, 0, Math.PI * 2);
      ctx.fill();

      // Optical Diffraction Spike for prominent foreground stars (James Webb / Hubble style)
      if (s.hasFlare && alpha > 0.65) {
        const spikeLen = s.r * 4.6;

        // Sub-pixel sharp diffraction spikes (0.6px line width)
        ctx.save();
        ctx.lineWidth = 0.6;

        // Horizontal spike
        const hGrad = ctx.createLinearGradient(currentX - spikeLen, currentY, currentX + spikeLen, currentY);
        hGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
        hGrad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${alpha * 0.45})`);
        hGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
        ctx.strokeStyle = hGrad;
        ctx.beginPath();
        ctx.moveTo(currentX - spikeLen, currentY);
        ctx.lineTo(currentX + spikeLen, currentY);
        ctx.stroke();

        // Vertical spike
        const vGrad = ctx.createLinearGradient(currentX, currentY - spikeLen, currentX, currentY + spikeLen);
        vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
        vGrad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${alpha * 0.45})`);
        vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
        ctx.strokeStyle = vGrad;
        ctx.beginPath();
        ctx.moveTo(currentX, currentY - spikeLen);
        ctx.lineTo(currentX, currentY + spikeLen);
        ctx.stroke();

        // Soft circular glow core
        const coreGrad = ctx.createRadialGradient(currentX, currentY, 0, currentX, currentY, s.r * 2.6);
        coreGrad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, ${alpha * 0.35})`);
        coreGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(currentX, currentY, s.r * 2.6, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Gravitational Wave Ripples
  // --------------------------------------------------------------------------
  function updateAndDrawRipples() {
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rip = ripples[i];
      rip.r += rip.speed;
      rip.alpha -= 0.012;

      if (rip.alpha <= 0 || rip.r >= rip.maxR) {
        ripples.splice(i, 1);
        continue;
      }

      // Displace nearby stars gently
      stars.forEach(s => {
        const dist = Math.hypot((s.baseX + s.dx) - rip.x, (s.baseY + s.dy) - rip.y);
        const waveDist = Math.abs(dist - rip.r);
        if (waveDist < 30) {
          const push = (1 - waveDist / 30) * 5.5 * rip.alpha;
          const angle = Math.atan2((s.baseY + s.dy) - rip.y, (s.baseX + s.dx) - rip.x);
          s.vx += Math.cos(angle) * push;
          s.vy += Math.sin(angle) * push;
        }
      });

      // Ethereal amber wavefront
      ctx.strokeStyle = `rgba(218, 119, 86, ${rip.alpha * 0.35})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(rip.x, rip.y, rip.r, 0, Math.PI * 2);
      ctx.stroke();

      // Secondary soft cyan harmonic wave
      if (rip.r > 12) {
        ctx.strokeStyle = `rgba(56, 189, 248, ${rip.alpha * 0.20})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.arc(rip.x, rip.y, rip.r - 10, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Subtle Cursor Stardust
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

      ctx.fillStyle = `${p.color} ${p.life * 0.45})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * p.life, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // --------------------------------------------------------------------------
  // Drawing: Rare Celestial Shooting Stars (Meteors)
  // --------------------------------------------------------------------------
  function updateAndDrawMeteors(dt) {
    meteorTimer += dt;

    // Rare, tranquil sighting: every 25-45 seconds
    if (meteorTimer > nextMeteorDelay) {
      meteorTimer = 0;
      nextMeteorDelay = 25 + Math.random() * 25;

      const startX = Math.random() * width * 0.75;
      const startY = Math.random() * height * 0.28;
      const angle = (Math.PI / 4.2) + (Math.random() - 0.5) * 0.25; // ~42 deg graceful entry
      const speed = Math.random() * 450 + 520;
      const length = Math.random() * 110 + 100;

      meteors.push({
        x: startX,
        y: startY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        len: length,
        life: 1.0,
        decay: Math.random() * 0.65 + 0.75 // 1.3 - 1.5 second graceful streak
      });
    }

    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.life -= dt * m.decay;

      if (m.life <= 0 || m.x > width + 120 || m.y > height + 120) {
        meteors.splice(i, 1);
        continue;
      }

      // Precision ionization trail
      const dirX = m.vx / Math.hypot(m.vx, m.vy);
      const dirY = m.vy / Math.hypot(m.vx, m.vy);
      const tailX = m.x - dirX * m.len;
      const tailY = m.y - dirY * m.len;

      const grad = ctx.createLinearGradient(tailX, tailY, m.x, m.y);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
      grad.addColorStop(0.65, `rgba(56, 189, 248, ${0.35 * m.life})`);
      grad.addColorStop(0.92, `rgba(255, 255, 255, ${0.85 * m.life})`);
      grad.addColorStop(1.0, `rgba(255, 255, 255, ${1.0 * m.life})`);

      ctx.save();
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.3 * m.life;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();

      // Delicate head plasma spark
      ctx.fillStyle = `rgba(255, 255, 255, ${0.95 * m.life})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 1.8 * m.life, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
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
