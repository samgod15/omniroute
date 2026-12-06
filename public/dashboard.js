/* Usage dashboard: Chat / Usage view switch, OmniRoute usage charts (from /api/usage)
   and live host lines (from /api/metrics). Vanilla SVG, tweened with requestAnimationFrame. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const main = document.querySelector('.main-workspace');
  const view = $('dashboardView');
  if (!main || !view) return;

  const NS = 'http://www.w3.org/2000/svg';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PALETTE = ['var(--amber)', 'var(--teal)', 'var(--violet)', 'var(--c-disk)', 'var(--rose)', 'var(--text-faint)'];
  const PROVIDER_NAMES = {
    gemini: 'Gemini', 'cloudflare-ai': 'Cloudflare', 'duckduckgo-web': 'DuckDuckGo',
    claude: 'Claude (paid)', anthropic: 'Claude (paid)', uncloseai: 'UncloseAI', openrouter: 'OpenRouter'
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const providerName = (p) => PROVIDER_NAMES[p] || p;
  const fmtInt = (n) => Math.round(n).toLocaleString();
  const fmtCompact = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(0) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : fmtInt(n);
  const fmtMs = (ms) => ms == null ? '–' : ms >= 1000 ? (ms / 1000).toFixed(ms >= 10000 ? 0 : 1) + ' s' : Math.round(ms) + ' ms';
  const el = (tag, attrs = {}, parent) => {
    const node = document.createElementNS(NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  };
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  // Tween any numeric array (or number) from its last value; cb receives the interpolated value each frame
  const tweens = new Map();
  function tween(key, to, cb, dur = 700) {
    const prev = tweens.get(key);
    if (prev) cancelAnimationFrame(prev.raf);
    const from = prev ? prev.current : (Array.isArray(to) ? to.map(() => 0) : 0);
    const state = { current: from, raf: 0 };
    tweens.set(key, state);
    if (reduceMotion) { state.current = to; cb(to); return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const k = ease(t);
      state.current = Array.isArray(to)
        ? to.map((v, i) => (from[i] ?? 0) + (v - (from[i] ?? 0)) * k)
        : from + (to - from) * k;
      cb(state.current);
      if (t < 1) state.raf = requestAnimationFrame(step);
    };
    state.raf = requestAnimationFrame(step);
  }

  // ------------------------------------------------------------ view switch
  const tabs = document.querySelectorAll('.view-tab');
  let usageTimer = null, hostTimer = null;

  function setView(name) {
    const usage = name === 'usage';
    main.dataset.view = usage ? 'usage' : 'chat';
    view.hidden = !usage;
    tabs.forEach((t) => {
      const on = t.dataset.view === main.dataset.view;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    try { localStorage.setItem('studio-view', main.dataset.view); } catch (_) {}
    if (usage) start(); else stop();
  }
  tabs.forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));
  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === '1' || e.key === '2')) { e.preventDefault(); setView(e.key === '1' ? 'chat' : 'usage'); }
  });

  function start() {
    loadUsage();
    pollHost();
    clearInterval(usageTimer); clearInterval(hostTimer);
    usageTimer = setInterval(loadUsage, 15000);
    hostTimer = setInterval(pollHost, 2000);
  }
  function stop() { clearInterval(usageTimer); clearInterval(hostTimer); usageTimer = hostTimer = null; }
  document.addEventListener('visibilitychange', () => {
    if (main.dataset.view !== 'usage') return;
    if (document.hidden) stop(); else start();
  });
  $('dashRefreshBtn')?.addEventListener('click', loadUsage);

  // ------------------------------------------------------------ usage
  let lastUsage = null;
  async function loadUsage() {
    try {
      const res = await fetch('/api/usage');
      const data = await res.json();
      lastUsage = data;
      renderUsage(data);
      $('dashUpdated').textContent = data.total
        ? `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}. Refreshes every 15 seconds.`
        : 'No requests in the last 24 hours. Send a chat through free-coding and they will show up here.';
    } catch (err) {
      $('dashUpdated').textContent = `Could not read usage: ${err.message}. Is the studio server running?`;
    }
  }

  function renderUsage(d) {
    setKpi('total', d.total, fmtInt);
    setKpi('success', d.successRate == null ? null : d.successRate * 100, (v) => Math.round(v) + '%');
    setKpi('tokens', d.tokensIn + d.tokensOut, fmtCompact);
    setKpi('latency', d.avgLatency, fmtMs);
    renderRoute(d);
    renderTraffic(d.hourly);
    renderDonut(d.providers);
    renderLatency(d.latency);
    renderRecent(d.recent);
  }

  function setKpi(key, value, fmt) {
    const node = document.querySelector(`[data-kpi="${key}"]`);
    if (!node) return;
    if (value == null) { node.textContent = '–'; return; }
    tween('kpi-' + key, value, (v) => { node.textContent = fmt(v); }, 900);
  }

  // ------------------------------------------------------------ route map
  let routeDrawn = false;
  function renderRoute(d) {
    const box = $('routeMap');
    const draw = routeDrawn ? '' : ' route-draw';
    routeDrawn = true;
    const providers = d.providers.slice(0, 6);
    if (!providers.length) { box.innerHTML = '<div class="route-empty">Nothing routed yet.</div>'; return; }
    const W = 820, rowH = 58, H = Math.max(200, providers.length * rowH + 30);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Requests from Claude Code through OmniRoute to each provider' });
    const midY = H / 2;
    const max = Math.max(...providers.map((p) => p.requests), 1);
    const widthFor = (n) => Math.max(2.5, (n / max) * 26);

    // Feed: Claude Code -> OmniRoute
    const feed = el('path', { d: `M 160 ${midY} L 330 ${midY}`, class: 'route-path feed' + draw, 'stroke-width': widthFor(max) }, svg);
    feed.id = 'route-feed';

    const paths = [];
    providers.forEach((p, i) => {
      const y = 15 + rowH / 2 + i * rowH + (H - 30 - providers.length * rowH) / 2;
      const okShare = p.requests ? p.ok / p.requests : 0;
      const w = widthFor(p.requests);
      const d0 = `M 490 ${midY} C 570 ${midY}, 540 ${y}, 610 ${y}`;
      // Successful share in teal, failed share in rose, stacked by width
      const okW = Math.max(okShare > 0 ? 2 : 0, w * okShare), errW = Math.max(okShare < 1 ? 2 : 0, w * (1 - okShare));
      if (errW) el('path', { d: d0, class: 'route-path err' + draw, 'stroke-width': errW + okW, style: `animation-delay:${0.25 + i * 0.08}s` }, svg);
      if (okW) {
        const ok = el('path', { d: d0, class: 'route-path ok' + draw, 'stroke-width': okW, style: `animation-delay:${0.25 + i * 0.08}s` }, svg);
        ok.id = 'route-p' + i;
        paths.push({ id: ok.id, share: p.requests / max });
      }

      const g = el('g', { class: 'route-node', transform: `translate(612 ${y - 22})` }, svg);
      el('rect', { width: 206, height: 44, rx: 11 }, g);
      el('circle', { cx: 18, cy: 22, r: 5, fill: okShare >= 0.5 ? 'var(--teal)' : 'var(--rose)' }, g);
      const name = el('text', { x: 32, y: 19 }, g); name.textContent = providerName(p.name);
      const sub = el('text', { x: 32, y: 34, class: 'sub' }, g);
      sub.textContent = `${fmtInt(p.requests)} requests, ${Math.round(okShare * 100)}% answered`;
    });

    const nodes = [
      { x: 0, label: 'Claude Code', sub: 'claude-free, this studio', hub: false },
      { x: 330, label: 'OmniRoute', sub: `${fmtInt(d.total)} calls, ${d.comboShare == null ? 0 : Math.round(d.comboShare * 100)}% by combo`, hub: true }
    ];
    nodes.forEach((n) => {
      const g = el('g', { class: 'route-node' + (n.hub ? ' hub' : ''), transform: `translate(${n.x} ${midY - 30})` }, svg);
      el('rect', { width: 160, height: 60, rx: 13 }, g);
      const t = el('text', { x: 16, y: 27, class: n.hub ? 'big' : '' }, g); t.textContent = n.label;
      const s = el('text', { x: 16, y: 45, class: 'sub' }, g); s.textContent = n.sub;
    });

    // Packets travel along live routes; faster on busier routes
    if (!reduceMotion) {
      const addPacket = (pathId, dur, begin) => {
        const c = el('circle', { r: 3.2, class: 'route-packet' }, svg);
        const anim = el('animateMotion', { dur: dur + 's', repeatCount: 'indefinite', begin: begin + 's' }, c);
        el('mpath', { href: '#' + pathId }, anim);
      };
      addPacket('route-feed', 1.6, 0);
      addPacket('route-feed', 1.6, 0.8);
      paths.forEach((p, i) => {
        const dur = 2.6 - p.share * 1.4;
        addPacket(p.id, dur, 0.3 + i * 0.2);
        if (p.share > 0.4) addPacket(p.id, dur, 0.3 + i * 0.2 + dur / 2);
      });
    }
    box.replaceChildren(svg);
  }

  // ------------------------------------------------------------ traffic chart
  function makeTip(box) {
    let tip = box.querySelector('.chart-tip');
    if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; box.appendChild(tip); }
    return tip;
  }

  function renderTraffic(hours) {
    const box = $('trafficChart');
    const W = Math.max(320, box.clientWidth), H = box.clientHeight || 220;
    const pad = { l: 34, r: 40, t: 10, b: 24 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const req = hours.map((h) => h.requests), err = hours.map((h) => h.errors), tok = hours.map((h) => h.tokens);
    const maxReq = Math.max(4, ...req), maxTok = Math.max(1, ...tok);
    const bw = iw / hours.length;

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Requests and tokens per hour over the last 24 hours' });
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + ih - (ih * i) / 4;
      el('line', { x1: pad.l, x2: W - pad.r, y1: y, y2: y, class: 'grid-line' }, svg);
      const t = el('text', { x: pad.l - 8, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' }, svg);
      t.textContent = Math.round((maxReq * i) / 4);
      const t2 = el('text', { x: W - pad.r + 8, y: y + 3.5, class: 'axis-text' }, svg);
      t2.textContent = fmtCompact((maxTok * i) / 4);
    }
    hours.forEach((h, i) => {
      if (i % 4 !== 3) return;
      const t = el('text', { x: pad.l + bw * i + bw / 2, y: H - 6, 'text-anchor': 'middle', class: 'axis-text' }, svg);
      t.textContent = new Date(h.t).toLocaleTimeString([], { hour: 'numeric' });
    });

    const reqBars = hours.map((_, i) => el('rect', { x: pad.l + bw * i + bw * 0.18, width: bw * 0.64, rx: Math.min(4, bw * 0.2), fill: 'var(--amber)', opacity: 0.85 }, svg));
    const errBars = hours.map((_, i) => el('rect', { x: pad.l + bw * i + bw * 0.18, width: bw * 0.64, rx: Math.min(4, bw * 0.2), fill: 'var(--rose)' }, svg));
    const defs = el('defs', {}, svg);
    const grad = el('linearGradient', { id: 'tokFill', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0%', 'stop-color': 'var(--teal)', 'stop-opacity': 0.28 }, grad);
    el('stop', { offset: '100%', 'stop-color': 'var(--teal)', 'stop-opacity': 0 }, grad);
    const area = el('path', { fill: 'url(#tokFill)' }, svg);
    const line = el('path', { fill: 'none', stroke: 'var(--teal)', 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
    const hover = el('line', { class: 'hover-line', y1: pad.t, y2: pad.t + ih, opacity: 0 }, svg);

    const draw = (vals) => {
      const [r, e, t] = [vals.slice(0, 24), vals.slice(24, 48), vals.slice(48)];
      r.forEach((v, i) => { const h = (v / maxReq) * ih; reqBars[i].setAttribute('y', pad.t + ih - h); reqBars[i].setAttribute('height', Math.max(0, h)); });
      e.forEach((v, i) => { const h = (v / maxReq) * ih; errBars[i].setAttribute('y', pad.t + ih - h); errBars[i].setAttribute('height', Math.max(0, h)); });
      const pts = t.map((v, i) => [pad.l + bw * i + bw / 2, pad.t + ih - (v / maxTok) * ih]);
      const dLine = smooth(pts);
      line.setAttribute('d', dLine);
      area.setAttribute('d', `${dLine} L ${pts[pts.length - 1][0]} ${pad.t + ih} L ${pts[0][0]} ${pad.t + ih} Z`);
    };
    tween('traffic', [...req, ...err, ...tok], draw, 900);
    box.replaceChildren(svg);

    const tip = makeTip(box);
    svg.addEventListener('mousemove', (ev) => {
      const r = svg.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(23, Math.floor((x - pad.l) / bw)));
      const h = hours[i];
      const cx = pad.l + bw * i + bw / 2;
      hover.setAttribute('x1', cx); hover.setAttribute('x2', cx); hover.setAttribute('opacity', 1);
      tip.innerHTML = `${new Date(h.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}<br><b>${h.requests}</b> requests, <b>${fmtCompact(h.tokens)}</b> tokens${h.errors ? `<br><span style="color:var(--rose)">${h.errors} failed</span>` : ''}`;
      const px = (cx / W) * r.width;
      tip.style.transform = `translate(${Math.min(px + 12, r.width - tip.offsetWidth - 4)}px, 8px)`;
      tip.classList.add('show');
    });
    svg.addEventListener('mouseleave', () => { tip.classList.remove('show'); hover.setAttribute('opacity', 0); });
  }

  function smooth(pts) {
    if (pts.length < 2) return '';
    let d = `M ${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const mx = (x0 + x1) / 2;
      d += ` C ${mx} ${y0}, ${mx} ${y1}, ${x1} ${y1}`;
    }
    return d;
  }

  // ------------------------------------------------------------ donut
  function renderDonut(providers) {
    const box = $('providerDonut');
    const total = providers.reduce((s, p) => s + p.requests, 0);
    if (!total) { box.innerHTML = '<p class="muted">No traffic yet.</p>'; return; }
    const R = 62, C = 2 * Math.PI * R;
    const top = providers.slice(0, 5);
    const rest = providers.slice(5).reduce((s, p) => s + p.requests, 0);
    const items = rest ? [...top, { name: 'other', requests: rest }] : top;

    const svg = el('svg', { viewBox: '0 0 170 170', role: 'img', 'aria-label': 'Share of requests by provider' });
    el('circle', { cx: 85, cy: 85, r: R, fill: 'none', stroke: 'var(--surface-3)', 'stroke-width': 18 }, svg);
    const g = el('g', { transform: 'rotate(-90 85 85)' }, svg);
    const segs = items.map((p, i) => el('circle', { cx: 85, cy: 85, r: R, class: 'donut-seg', stroke: PALETTE[i % PALETTE.length], 'stroke-dasharray': `0 ${C}` }, g));
    const center = el('text', { x: 85, y: 87, 'text-anchor': 'middle', class: 'donut-center' }, svg);
    center.textContent = Math.round((items[0].requests / total) * 100) + '%';
    const sub = el('text', { x: 85, y: 105, 'text-anchor': 'middle', class: 'donut-center-sub' }, svg);
    sub.textContent = providerName(items[0].name);

    const shares = items.map((p) => p.requests / total);
    tween('donut', shares, (vals) => {
      let acc = 0;
      vals.forEach((v, i) => {
        const len = Math.max(0, v * C - 2);
        segs[i].setAttribute('stroke-dasharray', `${len} ${C - len}`);
        segs[i].setAttribute('stroke-dashoffset', String(-acc * C));
        acc += v;
      });
    }, 1000);

    const legend = document.createElement('div');
    legend.className = 'donut-legend';
    legend.innerHTML = items.map((p, i) => `<div><i style="background:${PALETTE[i % PALETTE.length]}"></i><span>${esc(providerName(p.name))}</span><b>${fmtInt(p.requests)}</b></div>`).join('');
    segs.forEach((s, i) => s.addEventListener('mouseenter', () => {
      center.textContent = Math.round(shares[i] * 100) + '%';
      sub.textContent = providerName(items[i].name);
    }));
    box.replaceChildren(svg, legend);
  }

  // ------------------------------------------------------------ latency bars
  function renderLatency(models) {
    const box = $('latencyBars');
    if (!models.length) { box.innerHTML = '<p class="muted">No successful calls yet.</p>'; return; }
    const max = Math.max(...models.map((m) => m.avg), 1);
    box.innerHTML = models.map((m) => `
      <div class="bar-row" title="${esc(m.name)} (${m.n} calls)">
        <span class="bar-name">${esc(m.name)}</span>
        <span class="bar-val">${fmtMs(m.avg)}</span>
        <div class="bar-track"><div class="bar-fill" data-w="${(m.avg / max) * 100}"></div></div>
      </div>`).join('');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      box.querySelectorAll('.bar-fill').forEach((b) => { b.style.width = b.dataset.w + '%'; });
    }));
  }

  // ------------------------------------------------------------ recent table
  function renderRecent(rows) {
    const body = $('recentRows');
    if (!rows.length) { body.innerHTML = '<tr><td colspan="6" class="muted">No requests yet</td></tr>'; return; }
    body.innerHTML = rows.map((r) => {
      const ok = r.status >= 200 && r.status < 400;
      const when = new Date(r.t);
      const sameDay = when.toDateString() === new Date().toDateString();
      return `<tr>
        <td>${sameDay ? '' : when.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' '}${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
        <td class="model">${esc(r.model)}</td>
        <td>${esc(providerName(r.provider))}${r.combo ? ` <span class="muted">via ${esc(r.combo)}</span>` : ''}</td>
        <td class="num">${r.tokens ? fmtInt(r.tokens) : '–'}</td>
        <td class="num">${fmtMs(r.duration)}</td>
        <td><span class="status-pill ${ok ? 'ok' : 'err'}">${ok ? 'Answered' : 'Failed ' + (r.status ?? '')}</span></td>
      </tr>`;
    }).join('');
  }

  // ------------------------------------------------------------ live host chart
  const HOST_LEN = 60;
  const host = { cpu: [], gpu: [], mem: [] };
  let hostSvg = null;

  async function pollHost() {
    try {
      const m = await (await fetch('/api/metrics')).json();
      push('cpu', m.cpu?.pct);
      push('gpu', m.gpu?.pct);
      push('mem', m.mem?.pct);
      drawHost(m);
    } catch (_) { /* the sheet shows sensor errors; keep the last frame here */ }
  }
  function push(k, v) {
    const arr = host[k];
    arr.push(typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, v)) : null);
    if (arr.length > HOST_LEN) arr.shift();
  }
  function drawHost(m) {
    const box = $('hostChart');
    const W = Math.max(320, box.clientWidth), H = box.clientHeight || 220;
    const pad = { l: 34, r: 12, t: 10, b: 24 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    if (!hostSvg || hostSvg.dataset.w !== String(W)) {
      hostSvg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'CPU, GPU and memory use over the last two minutes' });
      hostSvg.dataset.w = String(W);
      for (let i = 0; i <= 4; i++) {
        const y = pad.t + ih - (ih * i) / 4;
        el('line', { x1: pad.l, x2: W - pad.r, y1: y, y2: y, class: 'grid-line' }, hostSvg);
        const t = el('text', { x: pad.l - 8, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' }, hostSvg);
        t.textContent = i * 25 + '%';
      }
      const l1 = el('text', { x: pad.l, y: H - 6, class: 'axis-text' }, hostSvg); l1.textContent = '2 min ago';
      const l2 = el('text', { x: W - pad.r, y: H - 6, 'text-anchor': 'end', class: 'axis-text' }, hostSvg); l2.textContent = 'now';
      ['mem', 'gpu', 'cpu'].forEach((k) => {
        el('path', { 'data-k': k + '-area', fill: `var(--c-${k})`, opacity: 0.08 }, hostSvg);
        el('path', { 'data-k': k, fill: 'none', stroke: `var(--c-${k})`, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, hostSvg);
        el('circle', { 'data-k': k + '-dot', r: 3.5, fill: `var(--c-${k})` }, hostSvg);
        const lbl = el('text', { 'data-k': k + '-lbl', class: 'axis-text', 'text-anchor': 'end' }, hostSvg);
        lbl.style.fontWeight = '700';
      });
      box.replaceChildren(hostSvg);
    }
    const step = iw / (HOST_LEN - 1);
    ['cpu', 'gpu', 'mem'].forEach((k) => {
      const arr = host[k];
      const offset = HOST_LEN - arr.length;
      const pts = arr.map((v, i) => v == null ? null : [pad.l + (offset + i) * step, pad.t + ih - (v / 100) * ih]).filter(Boolean);
      const path = hostSvg.querySelector(`[data-k="${k}"]`);
      const area = hostSvg.querySelector(`[data-k="${k}-area"]`);
      const dot = hostSvg.querySelector(`[data-k="${k}-dot"]`);
      const lbl = hostSvg.querySelector(`[data-k="${k}-lbl"]`);
      if (pts.length < 2) { path.setAttribute('d', ''); area.setAttribute('d', ''); dot.setAttribute('r', 0); lbl.textContent = ''; return; }
      const d = smooth(pts);
      path.setAttribute('d', d);
      area.setAttribute('d', `${d} L ${pts[pts.length - 1][0]} ${pad.t + ih} L ${pts[0][0]} ${pad.t + ih} Z`);
      const [lx, ly] = pts[pts.length - 1];
      dot.setAttribute('cx', lx); dot.setAttribute('cy', ly); dot.setAttribute('r', 3.5);
      lbl.setAttribute('x', lx - 8); lbl.setAttribute('y', ly - 8);
      lbl.textContent = Math.round(arr[arr.length - 1]) + '%';
    });
  }

  // Charts are drawn in pixel units, so redraw on resize
  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      if (main.dataset.view !== 'usage' || !lastUsage) return;
      tweens.delete('traffic');
      renderTraffic(lastUsage.hourly);
      hostSvg = null;
      drawHost();
    });
  });

  let saved = 'chat';
  try { saved = localStorage.getItem('studio-view') || 'chat'; } catch (_) {}
  setView(saved);
})();
