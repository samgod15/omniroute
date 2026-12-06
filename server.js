// Claude Code Web GUI Server
// Zero external dependencies - pure Node.js HTTP + Server-Sent Events

const http = require('http');
const { spawn, exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const url = require('url');
const os = require('os');

const PORT = process.env.PORT || 3000;
const WORKSPACE_DIR = process.cwd();
const SESSIONS_FILE = path.join(WORKSPACE_DIR, '.web-sessions.json');
const SESSIONS_DATA_DIR = path.join(WORKSPACE_DIR, '.web-sessions-data');
const UPLOADS_DIR = path.join(WORKSPACE_DIR, 'uploads');

if (!fs.existsSync(SESSIONS_DATA_DIR)) {
  try { fs.mkdirSync(SESSIONS_DATA_DIR, { recursive: true }); } catch (_) {}
}
if (!fs.existsSync(UPLOADS_DIR)) {
  try { fs.mkdirSync(UPLOADS_DIR, { recursive: true }); } catch (_) {}
}

// In-memory active process tracking: sessionId -> ChildProcess
const activeProcesses = new Map();

// ----------------------------------------------------
// Host metrics: CPU / GPU / memory / disk utilisation
// ----------------------------------------------------

// CPU% is a delta between samples, so the first call after boot has no baseline
let prevCpuSample = null;

function cpuPercent() {
  const now = os.cpus().reduce((a, c) => {
    a.idle += c.times.idle;
    a.total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    return a;
  }, { idle: 0, total: 0 });
  const prev = prevCpuSample;
  prevCpuSample = now;
  if (!prev || now.total <= prev.total) return null;
  const busy = 1 - (now.idle - prev.idle) / (now.total - prev.total);
  return Math.max(0, Math.min(100, busy * 100));
}

// Resolves to stdout on exit code 0, else null. Never rejects, never hangs.
function runCmd(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let proc;
    try {
      proc = spawn(cmd, args, { windowsHide: true });
    } catch (_) {
      return done(null);
    }
    const timer = setTimeout(() => { try { proc.kill(); } catch (_) {} done(null); }, timeoutMs || 5000);
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', () => {});
    proc.on('error', () => { clearTimeout(timer); done(null); });
    proc.on('close', (code) => { clearTimeout(timer); done(code === 0 ? out : null); });
  });
}

// shortcut: NVIDIA only via nvidia-smi — returns null on AMD/Intel, upgrade when one is in use
async function readGpu() {
  const out = await runCmd('nvidia-smi', [
    '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
    '--format=csv,noheader,nounits'
  ], 4000);
  if (!out) return null;
  const f = out.trim().split('\n')[0].split(',').map((s) => s.trim());
  if (f.length < 5) return null;
  const used = Number(f[2]) * 1048576;
  const total = Number(f[3]) * 1048576;
  const pct = Number(f[1]);
  if (!Number.isFinite(pct)) return null;
  return {
    name: f[0],
    pct,
    memUsed: used,
    memTotal: total,
    memPct: total > 0 ? (used / total) * 100 : null,
    temp: Number.isFinite(Number(f[4])) ? Math.round(Number(f[4])) : null
  };
}

async function readDisks() {
  if (process.platform !== 'win32') return []; // shortcut: Windows only; add a `df -kP` parse if this ever runs elsewhere
  const out = await runCmd('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress"
  ], 10000);
  if (!out) return null;
  try {
    const raw = JSON.parse(out);
    return (Array.isArray(raw) ? raw : [raw])
      .filter((d) => d && d.Size > 0)
      .map((d) => ({
        name: d.DeviceID,
        total: d.Size,
        used: d.Size - d.FreeSpace,
        pct: ((d.Size - d.FreeSpace) / d.Size) * 100
      }));
  } catch (_) {
    return null;
  }
}

// Spawning a process per poll is wasteful, so hold the last good answer
const metricCache = { gpu: { at: 0, val: null }, disks: { at: 0, val: [] } };

async function cached(key, ttlMs, read) {
  const slot = metricCache[key];
  if (Date.now() - slot.at < ttlMs) return slot.val;
  const val = await read();
  // A failed read keeps the previous value rather than blanking the dashboard
  if (val !== null) slot.val = val;
  slot.at = Date.now();
  return slot.val;
}

// ----------------------------------------------------
// OmniRoute usage: each call log starts with a small "summary" object, so only
// the head of each file is read. Prompt bodies never leave this function.
// ----------------------------------------------------
const CALL_LOG_DIR = path.join(os.homedir(), '.omniroute', 'call_logs');
const USAGE_MAX_FILES = 1500;
let usageCache = { at: 0, val: null };

function readHead(file, bytes = 1400) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.toString('utf8', 0, n);
  } finally { fs.closeSync(fd); }
}

function parseSummary(head) {
  const str = (k) => { const m = head.match(new RegExp(`"${k}":"([^"]*)"`)); return m ? m[1] : null; };
  const num = (k) => { const m = head.match(new RegExp(`"${k}":(-?\\d+(?:\\.\\d+)?)`)); return m ? Number(m[1]) : null; };
  const ts = str('timestamp');
  if (!ts) return null;
  return {
    t: Date.parse(ts),
    status: num('status'),
    model: str('model') || str('requestedModel') || 'unknown',
    provider: str('provider') || 'unknown',
    combo: str('comboName'),
    duration: num('duration') || 0,
    tin: num('in') || 0,
    tout: num('out') || 0
  };
}

function listCallLogs() {
  if (!fs.existsSync(CALL_LOG_DIR)) return [];
  const days = fs.readdirSync(CALL_LOG_DIR).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
  const files = [];
  for (const day of days) {
    const dir = path.join(CALL_LOG_DIR, day);
    const names = fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort().reverse();
    for (const n of names) {
      files.push(path.join(dir, n));
      if (files.length >= USAGE_MAX_FILES) return files;
    }
  }
  return files;
}

async function usageStats() {
  if (usageCache.val && Date.now() - usageCache.at < 15000) return usageCache.val;
  const now = Date.now();
  const HOUR = 3600000;
  const hours = Array.from({ length: 24 }, (_, i) => ({
    t: Math.floor(now / HOUR) * HOUR - (23 - i) * HOUR, requests: 0, tokens: 0, errors: 0
  }));
  const providers = {}, models = {};
  const recent = [];
  let total = 0, ok = 0, tokensIn = 0, tokensOut = 0, durSum = 0, durCount = 0, combo = 0;

  for (const file of listCallLogs()) {
    let s;
    try { s = parseSummary(readHead(file)); } catch (_) { continue; }
    if (!s) continue;
    const success = s.status >= 200 && s.status < 400;
    if (recent.length < 14) recent.push(s);
    if (now - s.t > 24 * HOUR) continue;
    total++;
    if (success) ok++;
    if (s.combo) combo++;
    tokensIn += s.tin; tokensOut += s.tout;
    const slot = hours[23 - Math.floor((Math.floor(now / HOUR) * HOUR + HOUR - 1 - s.t) / HOUR)];
    if (slot) { slot.requests++; slot.tokens += s.tin + s.tout; if (!success) slot.errors++; }
    const p = providers[s.provider] || (providers[s.provider] = { requests: 0, ok: 0, tokens: 0 });
    p.requests++; if (success) p.ok++; p.tokens += s.tin + s.tout;
    if (success && s.duration > 0) {
      durSum += s.duration; durCount++;
      const m = models[s.model] || (models[s.model] = { provider: s.provider, n: 0, sum: 0 });
      m.n++; m.sum += s.duration;
    }
  }

  const val = {
    window: '24h',
    total, ok,
    successRate: total ? ok / total : null,
    tokensIn, tokensOut,
    avgLatency: durCount ? Math.round(durSum / durCount) : null,
    comboShare: total ? combo / total : null,
    hourly: hours,
    providers: Object.entries(providers).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.requests - a.requests),
    latency: Object.entries(models).map(([name, v]) => ({ name, provider: v.provider, n: v.n, avg: Math.round(v.sum / v.n) }))
      .sort((a, b) => b.n - a.n).slice(0, 8),
    recent: recent.map(r => ({ t: r.t, status: r.status, model: r.model, provider: r.provider, combo: r.combo, duration: r.duration, tokens: r.tin + r.tout }))
  };
  usageCache = { at: Date.now(), val };
  return val;
}

// Load sessions from disk
function loadSessions() {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      return JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Error loading sessions:', err.message);
  }
  return [];
}

// Save sessions to disk
function saveSessions(sessions) {
  try {
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving sessions:', err.message);
  }
}

// Load message history for a specific session
function loadSessionMessages(sessionId) {
  try {
    const file = path.join(SESSIONS_DATA_DIR, `${sessionId}.json`);
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (err) {
    console.error('Error loading session messages:', err.message);
  }
  return [];
}

// Save a conversation turn into session history
function saveSessionMessageTurn(sessionId, turnData) {
  try {
    const file = path.join(SESSIONS_DATA_DIR, `${sessionId}.json`);
    let history = [];
    if (fs.existsSync(file)) {
      try { history = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {}
    }
    history.push(turnData);
    fs.writeFileSync(file, JSON.stringify(history, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving session message turn:', err.message);
  }
}

// ----------------------------------------------------
// Live runs: one entry per chat turn in flight. Output is buffered so a browser
// that refreshes mid-turn can reattach and replay everything it missed. The CLI
// process is not tied to the HTTP response, so closing the tab does not stop it.
// ----------------------------------------------------
const runs = new Map(); // key (session id, or temp key before the id is known) -> run

function runEmit(run, event, data) {
  run.events.push({ event, data });
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of run.listeners) {
    if (!res.writableEnded && !res.destroyed) res.write(frame);
  }
}

function attachRunListener(run, res) {
  for (const { event, data } of run.events) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  if (run.finished) { res.end(); return; }
  run.listeners.add(res);
  res.on('close', () => run.listeners.delete(res));
}

function runFinish(run) {
  run.finished = true;
  for (const res of run.listeners) {
    if (!res.writableEnded) res.end();
  }
  run.listeners.clear();
  if (runs.get(run.key) === run) runs.delete(run.key);
}

// The studio's runs use a lean Claude Code profile (no user plugins, hooks or
// memory loaded), which cuts ~90k input tokens per request. Override with
// STUDIO_CLAUDE_PROFILE, or set it to "default" to use the normal ~/.claude.
const DEFAULT_CLAUDE_DIR = path.join(os.homedir(), '.claude');
const LEAN_PROFILE_DIR = (() => {
  const p = process.env.STUDIO_CLAUDE_PROFILE;
  if (p === 'default') return null;
  const dir = p || path.join(DEFAULT_CLAUDE_DIR, 'profiles', 'omni-free');
  return fs.existsSync(dir) ? dir : null;
})();

// Does this config dir hold the transcript for a session id?
function hasTranscript(configDir, sessionId) {
  const projects = path.join(configDir, 'projects');
  try {
    return fs.readdirSync(projects).some(d => fs.existsSync(path.join(projects, d, `${sessionId}.jsonl`)));
  } catch (_) { return false; }
}

function claudeEnv(sessionId) {
  const omniroutePort = process.env.OMNIROUTE_PORT || '20128';
  const env = {
    ...process.env,
    ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL || `http://localhost:${omniroutePort}`,
    ANTHROPIC_AUTH_TOKEN: process.env.ANTHROPIC_AUTH_TOKEN || 'omniroute'
  };
  // Chats started before the lean profile keep resuming from the default dir.
  const legacy = sessionId && LEAN_PROFILE_DIR &&
    !hasTranscript(LEAN_PROFILE_DIR, sessionId) && hasTranscript(DEFAULT_CLAUDE_DIR, sessionId);
  if (LEAN_PROFILE_DIR && !legacy) env.CLAUDE_CONFIG_DIR = LEAN_PROFILE_DIR;
  return env;
}

// ----------------------------------------------------
// Session titles: a 2-3 word topic name, not the typed text.
// ----------------------------------------------------
const TITLE_STOPWORDS = new Set([
  'a', 'an', 'and', 'the', 'to', 'of', 'in', 'on', 'for', 'with', 'my', 'our', 'your', 'this',
  'that', 'it', 'is', 'are', 'be', 'can', 'you', 'me', 'please', 'now', 'let', 'lets', 'i', 'we',
  'so', 'do', 'how', 'what', 'why', 'make', 'help', 'need', 'want', 'some', 'just', 'from',
  'into', 'about', 'at', 'by', 'or', 'if', 'then', 'also', 'up', 'out', 'all', 're'
]);

// Offline fallback: the first few meaningful words, Title Cased.
function fallbackTitle(text) {
  const words = String(text || '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(w => w && !TITLE_STOPWORDS.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const picked = words.slice(0, 3).map(w => w.charAt(0).toUpperCase() + w.slice(1));
  return picked.length ? picked.join(' ') : 'New Chat';
}

// Ask the model for a topic title. One short, tool-free call; falls back on any failure.
function generateTitle(text, model) {
  return new Promise((resolve) => {
    const instruction =
      'Name the topic of this request in exactly 2 or 3 words, never 1 or 4. Title Case, no punctuation, no quotes. ' +
      'Reply with only the title.\n\nRequest:\n' + String(text).slice(0, 1200);
    const args = ['-p', instruction, '--output-format', 'text', '--permission-mode', 'plan'];
    if (model && model !== 'auto' && model !== '__custom__') args.push('--model', model);

    let out = '';
    let child;
    try {
      child = spawn(process.platform === 'win32' ? 'claude.exe' : 'claude', args, {
        cwd: WORKSPACE_DIR,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: claudeEnv()
      });
    } catch (_) {
      return resolve(fallbackTitle(text));
    }
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 20000);
    child.stdout.on('data', c => { out += c.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve(fallbackTitle(text)); });
    child.on('close', () => {
      clearTimeout(timer);
      // CLI warnings print before the answer, so the title is the last non-empty line
      const line = out.split('\n').map(l => l.trim()).filter(Boolean).pop() || '';
      const cleaned = line.replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, ' ').trim();
      const words = cleaned ? cleaned.split(' ') : [];
      const ok = words.length >= 1 && words.length <= 4 && cleaned.length <= 40;
      resolve(ok ? cleaned : fallbackTitle(text));
    });
  });
}

// Create the sidebar entry as soon as the CLI reports its session id, so a chat
// that is still running is already listed (and survives a refresh).
function registerSession(id, prompt, model) {
  const sessions = loadSessions();
  if (sessions.some(s => s.id === id)) return;
  const now = new Date().toISOString();
  sessions.unshift({
    id,
    title: fallbackTitle(prompt),
    titleAuto: true,
    lastPrompt: prompt.slice(0, 45) + (prompt.length > 45 ? '...' : ''),
    createdAt: now,
    updatedAt: now,
    model: model || 'auto'
  });
  saveSessions(sessions);

  // shortcut: AI titles cost one model call per new chat; off unless TITLE_MODEL is set (e.g. a cheap Gemini model via OmniRoute)
  const titleModel = process.env.TITLE_MODEL;
  if (!titleModel) return;
  generateTitle(prompt, titleModel).then(title => {
    const list = loadSessions();
    const s = list.find(x => x.id === id);
    // Only replace the title if the user has not renamed the chat in the meantime.
    if (s && s.titleAuto) {
      s.title = title;
      saveSessions(list);
    }
  });
}

// Helper: Read request body as JSON
function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) { // 50MB limit
        reject(new Error('Request entity too large'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// Helper: Serve static file with correct content type
function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/plain; charset=utf-8'
  };

  const contentType = mimeTypes[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Server error' }));
      }
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// Helper: Build file tree of workspace
function getWorkspaceFileTree(dir, relativeTo = dir, maxDepth = 4, currentDepth = 0) {
  if (currentDepth > maxDepth) return null;
  const items = [];
  const IGNORED = new Set(['.git', 'node_modules', '.claude', '.omniroute', '.cache', 'dist', 'build']);

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(relativeTo, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        const children = getWorkspaceFileTree(fullPath, relativeTo, maxDepth, currentDepth + 1);
        items.push({
          name: entry.name,
          path: relPath,
          type: 'directory',
          children: children || []
        });
      } else {
        const stats = fs.statSync(fullPath);
        items.push({
          name: entry.name,
          path: relPath,
          type: 'file',
          size: stats.size,
          updatedAt: stats.mtime
        });
      }
    }
  } catch (err) {
    console.error('Error scanning dir:', dir, err.message);
  }

  // Sort directories first, then alphabetically
  items.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return items;
}

// Create HTTP Server
const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const method = req.method;

  // Enable CORS for local dev
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // ----------------------------------------------------
  // API: Get workspace status & configuration
  // ----------------------------------------------------
  // ----------------------------------------------------
  // API: Live host utilisation (CPU / GPU / memory / disk)
  // ----------------------------------------------------
  if (method === 'GET' && pathname === '/api/metrics') {
    const [gpu, disks] = await Promise.all([
      cached('gpu', 1500, readGpu),
      cached('disks', 30000, readDisks)
    ]);
    const memTotal = os.totalmem();
    const memUsed = memTotal - os.freemem();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      cpu: {
        pct: cpuPercent(),
        model: os.cpus()[0] && os.cpus()[0].model.replace(/\s+/g, ' ').trim(),
        cores: os.cpus().length
      },
      mem: { pct: (memUsed / memTotal) * 100, used: memUsed, total: memTotal },
      gpu,
      disks,
      uptime: os.uptime(),
      activeRuns: activeProcesses.size
    }));
    return;
  }

  // ----------------------------------------------------
  // API: /btw side question. One direct call to OmniRoute, no tools and no session,
  // so it answers while a run is still going and costs a fraction of a CLI turn.
  // ----------------------------------------------------
  if (method === 'POST' && pathname === '/api/aside') {
    let body;
    try { body = await parseJsonBody(req); } catch (_) { body = {}; }
    const question = String(body.question || '').trim().slice(0, 4000);
    if (!question) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Type a question after /btw' }));
      return;
    }
    const env = claudeEnv();
    const picked = String(body.model || '');
    const model = !picked || picked === 'auto' || picked === '__custom__' ? 'free-coding' : picked;
    const context = String(body.context || '').slice(-6000);
    const system = 'You are answering a quick side question while the user waits for a longer coding task to finish. ' +
      'Answer briefly and directly in Markdown. You cannot run tools or see files beyond the context given.' +
      (context ? `\n\nRecent conversation, for context:\n${context}` : '');
    // Streams plain text back to the browser. OmniRoute's non-streaming path can stall
    // on Gemini, so ask for SSE and forward only the text deltas.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    req.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const r = await fetch(env.ANTHROPIC_BASE_URL.replace(/\/+$/, '') + '/v1/messages', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
          'Authorization': `Bearer ${env.ANTHROPIC_AUTH_TOKEN}`
        },
        body: JSON.stringify({ model, max_tokens: 1200, stream: true, system, messages: [{ role: 'user', content: question }] })
      });
      if (!r.ok || !r.body) {
        const data = await r.json().catch(() => ({}));
        throw new Error((data.error && (data.error.message || data.error)) || `OmniRoute answered ${r.status}`);
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of r.body) {
        buf += decoder.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          try {
            const ev = JSON.parse(line.slice(5));
            if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') res.write(ev.delta.text);
            else if (ev.type === 'error') res.write(`\n\n_Error: ${(ev.error && ev.error.message) || 'stream error'}_`);
          } catch (_) { /* keep-alive or partial line */ }
        }
      }
      res.end();
    } catch (err) {
      const msg = err.name === 'AbortError' ? 'The side question timed out after 90 seconds' : String(err.message || err);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: msg }));
      } else {
        res.end(`\n\n_${msg}_`);
      }
    } finally {
      clearTimeout(timer);
    }
    return;
  }

  // ----------------------------------------------------
  // API: OmniRoute usage stats, aggregated from its call logs
  // ----------------------------------------------------
  if (method === 'GET' && pathname === '/api/usage') {
    const data = await usageStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
    return;
  }

  if (method === 'GET' && pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // No env vars here: ANTHROPIC_AUTH_TOKEN and friends must not reach the browser
    res.end(JSON.stringify({
      cwd: WORKSPACE_DIR,
      platform: process.platform,
      nodeVersion: process.version,
      port: PORT,
      hostname: os.hostname(),
      osRelease: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      cpu: os.cpus()[0] && os.cpus()[0].model,
      cores: os.cpus().length,
      memTotal: os.totalmem(),
      memFree: os.freemem(),
      uptime: os.uptime(),
      user: os.userInfo().username,
      baseUrl: process.env.ANTHROPIC_BASE_URL || '(default)',
      activeRuns: activeProcesses.size
    }));
    return;
  }

  // ----------------------------------------------------
  // API: Check OmniRoute health & available models
  // ----------------------------------------------------
  if (method === 'GET' && pathname === '/api/omniroute') {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const response = await fetch('http://localhost:20128/health', { signal: controller.signal });
      clearTimeout(timeoutId);
      const text = await response.text();
      let data = text;
      try { data = JSON.parse(text); } catch (_) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ online: true, data }));
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ online: false, error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------
  // API: List Sessions
  // ----------------------------------------------------
  if (method === 'GET' && pathname === '/api/sessions') {
    const sessions = loadSessions().map(s => ({ ...s, running: runs.has(s.id) }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(sessions));
    return;
  }

  // ----------------------------------------------------
  // API: Get Session Message History
  // ----------------------------------------------------
  if (method === 'GET' && pathname.startsWith('/api/sessions/') && pathname.endsWith('/messages')) {
    const id = pathname.replace('/api/sessions/', '').replace('/messages', '');
    const messages = loadSessionMessages(id);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(messages));
    return;
  }

  // ----------------------------------------------------
  // API: Delete a Session
  // ----------------------------------------------------
  if (method === 'DELETE' && pathname.startsWith('/api/sessions/')) {
    const id = pathname.replace('/api/sessions/', '');
    let sessions = loadSessions();
    sessions = sessions.filter(s => s.id !== id);
    saveSessions(sessions);
    try {
      const dataFile = path.join(SESSIONS_DATA_DIR, `${id}.json`);
      if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
    } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true }));
    return;
  }

  // ----------------------------------------------------
  // API: Rename a Session
  // ----------------------------------------------------
  if (method === 'POST' && pathname === '/api/sessions/rename') {
    try {
      const body = await parseJsonBody(req);
      const { id, title } = body;
      if (!id || !title) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing id or title' }));
        return;
      }
      let sessions = loadSessions();
      const sess = sessions.find(s => s.id === id);
      if (sess) {
        sess.title = title.trim();
        sess.titleAuto = false;
        sess.updatedAt = new Date().toISOString();
        saveSessions(sessions);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, session: sess }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Session not found' }));
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------
  // API: Workspace File Tree
  // ----------------------------------------------------
  if (method === 'GET' && pathname === '/api/files') {
    const tree = getWorkspaceFileTree(WORKSPACE_DIR);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ root: WORKSPACE_DIR, tree }));
    return;
  }

  // ----------------------------------------------------
  // API: Upload file or picture
  // ----------------------------------------------------
  if (method === 'POST' && pathname === '/api/upload') {
    try {
      const body = await parseJsonBody(req);
      const { name, data } = body;
      if (!name || !data) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing name or data' }));
        return;
      }

      if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      }

      const safeName = Date.now() + '_' + path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
      const targetPath = path.join(UPLOADS_DIR, safeName);
      const relPath = path.relative(WORKSPACE_DIR, targetPath).replace(/\\/g, '/');

      const base64Data = data.includes(',') ? data.split(',')[1] : data;
      const buffer = Buffer.from(base64Data, 'base64');
      fs.writeFileSync(targetPath, buffer);

      const ext = path.extname(safeName).toLowerCase();
      const imageExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.bmp']);
      const isImage = imageExts.has(ext);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        id: safeName,
        name: name,
        filename: safeName,
        originalName: name,
        path: relPath,
        relPath: relPath,
        size: buffer.length,
        isImage,
        url: `/uploads/${safeName}`
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------
  // API: Read and visualising files (Code, Images, Markdown, HTML)
  // ----------------------------------------------------
  if (method === 'GET' && pathname === '/api/file') {
    let relPath = parsedUrl.query.path;
    if (!relPath) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing path' }));
      return;
    }
    relPath = relPath.replace(/^[/\\]+/, '');
    const safePath = path.resolve(WORKSPACE_DIR, relPath);
    if (!safePath.startsWith(WORKSPACE_DIR)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Access denied' }));
      return;
    }
    try {
      const stats = fs.statSync(safePath);
      const ext = path.extname(safePath).toLowerCase();
      const imageExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.bmp']);

      if (imageExts.has(ext)) {
        if (stats.size > 15 * 1024 * 1024) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Image too large (> 15MB)' }));
          return;
        }
        const fileData = fs.readFileSync(safePath);
        const base64 = fileData.toString('base64');
        const mime = ext === '.svg' ? 'image/svg+xml' : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : `image/${ext.slice(1)}`);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          path: relPath,
          name: path.basename(safePath),
          isImage: true,
          dataUrl: `data:${mime};base64,${base64}`,
          size: stats.size,
          updatedAt: stats.mtime
        }));
        return;
      }

      if (stats.size > 3 * 1024 * 1024) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File too large to view (> 3MB)' }));
        return;
      }

      const content = fs.readFileSync(safePath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        path: relPath,
        name: path.basename(safePath),
        isImage: false,
        isMarkdown: ext === '.md',
        isHtml: ext === '.html' || ext === '.htm',
        ext: ext.slice(1),
        content,
        size: stats.size,
        updatedAt: stats.mtime
      }));
    } catch (err) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------
  // API: Stop active Claude process
  // ----------------------------------------------------
  if (method === 'POST' && pathname === '/api/stop') {
    try {
      const body = await parseJsonBody(req);
      const targetSessionId = body.sessionId;
      let killedCount = 0;

      for (const [sId, proc] of activeProcesses.entries()) {
        if (!targetSessionId || targetSessionId === sId) {
          try {
            if (process.platform === 'win32') {
              exec(`taskkill /pid ${proc.pid} /t /f`);
            } else {
              proc.kill('SIGTERM');
            }
            killedCount++;
          } catch (e) {
            console.error('Error killing process:', e.message);
          }
          activeProcesses.delete(sId);
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, killed: killedCount }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------
  // API: Chat (SSE Streaming to Claude Code CLI)
  // ----------------------------------------------------
  if (method === 'POST' && pathname === '/api/chat') {
    let body;
    try {
      body = await parseJsonBody(req);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON body' }));
      return;
    }

    const { prompt, attachments, sessionId, permissionMode, model } = body;

    let fullPrompt = (prompt || '').trim();
    if (Array.isArray(attachments) && attachments.length > 0) {
      const attachmentList = attachments.map(a => {
        const attPath = a.path || a.relPath || a.filename;
        const attName = a.name || a.originalName || a.filename;
        return `- ${attName}: ${attPath} (${a.isImage ? 'image' : 'file'})`;
      }).join('\n');

      if (fullPrompt) {
        fullPrompt += `\n\n[Attached workspace files]:\n${attachmentList}`;
      } else {
        fullPrompt = `[Attached workspace files]:\n${attachmentList}\nPlease inspect and analyze these attached files.`;
      }
    }

    if (!fullPrompt) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing prompt or attachments' }));
      return;
    }

    // Set up Server-Sent Events headers
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });

    // Construct CLI arguments
    const args = [
      '-p',
      fullPrompt,
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages'
    ];

    if (sessionId) {
      args.push('--resume', sessionId);
    }

    // Valid permission modes according to claude --help:
    const validModes = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];
    const pMode = validModes.includes(permissionMode) ? permissionMode : 'acceptEdits';
    args.push('--permission-mode', pMode);
    args.push('--permission-prompts', 'none');

    if (model && model !== 'auto' && model !== '__custom__') {
      args.push('--model', model);
    }

    console.log(`[Claude Exec] claude ${args.join(' ')}`);

    // Determine executable name for platform
    const claudeCmd = process.platform === 'win32' ? 'claude.exe' : 'claude';

    // The run owns the output; this HTTP response is just one listener on it.
    const run = {
      key: sessionId || `temp_${Date.now()}`,
      sessionId: sessionId || null,
      prompt,
      events: [],
      listeners: new Set(),
      finished: false
    };
    runs.set(run.key, run);
    attachRunListener(run, res);
    runEmit(run, 'run', { prompt, sessionId: run.sessionId, model: model || 'auto', startedAt: new Date().toISOString() });

    let proc;
    try {
      proc = spawn(claudeCmd, args, {
        cwd: WORKSPACE_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: claudeEnv(sessionId)
      });
    } catch (err) {
      runEmit(run, 'error', { message: `Failed to spawn Claude: ${err.message}` });
      runFinish(run);
      return;
    }

    activeProcesses.set(run.key, proc);

    let detectedSessionId = sessionId || null;
    let turnResultText = '';
    let turnAssistantText = '';
    let turnThinkingText = '';
    let turnResultStats = null;
    const turnTools = new Map(); // id -> { id, name, input, result }
    let stdoutBuffer = '';

    // Handle stdout chunks
    proc.stdout.on('data', chunk => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop(); // keep trailing incomplete chunk

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);

          // First announcement of the session id: re-key the run and list the chat now
          if (parsed.session_id && !detectedSessionId) {
            detectedSessionId = parsed.session_id;
            activeProcesses.delete(run.key);
            activeProcesses.set(detectedSessionId, proc);
            runs.delete(run.key);
            run.key = detectedSessionId;
            run.sessionId = detectedSessionId;
            runs.set(run.key, run);
            registerSession(detectedSessionId, prompt, model);
          }

          // Accumulate result text & stats
          if (parsed.type === 'result') {
            if (parsed.result) turnResultText = parsed.result;
            turnResultStats = {
              duration_ms: parsed.duration_ms,
              total_cost_usd: parsed.total_cost_usd,
              usage: parsed.usage
            };
          }

          // Stream events
          if (parsed.type === 'stream_event' && parsed.event) {
            const ev = parsed.event;
            if (ev.type === 'content_block_delta' && ev.delta) {
              if (ev.delta.type === 'text_delta') {
                turnAssistantText += ev.delta.text || '';
              } else if (ev.delta.type === 'thinking_delta') {
                turnThinkingText += ev.delta.thinking || '';
              }
            }
          }

          // Full assistant messages
          if (parsed.type === 'assistant' && parsed.message && Array.isArray(parsed.message.content)) {
            for (const item of parsed.message.content) {
              if (item.type === 'tool_use') {
                turnTools.set(item.id, {
                  id: item.id,
                  name: item.name,
                  input: item.input
                });
              } else if (item.type === 'text' && !turnAssistantText) {
                turnAssistantText = item.text;
              } else if (item.type === 'thinking' && !turnThinkingText) {
                turnThinkingText = item.thinking;
              }
            }
          }

          // Tool results from user message
          if (parsed.type === 'user' && parsed.message && Array.isArray(parsed.message.content)) {
            for (const item of parsed.message.content) {
              if (item.type === 'tool_result' && item.tool_use_id) {
                const existing = turnTools.get(item.tool_use_id);
                if (existing) {
                  existing.result = item.content;
                }
              }
            }
          }

          runEmit(run, 'claude', parsed);
        } catch (e) {
          // If not pure JSON (e.g. unrecognized model log), pass as raw
          runEmit(run, 'raw', { text: trimmed });
        }
      }
    });

    // Handle stderr
    proc.stderr.on('data', chunk => {
      const errText = chunk.toString('utf8');
      console.warn('[Claude STDERR]', errText);
      runEmit(run, 'stderr', { text: errText });
    });

    // Process completion
    proc.on('close', code => {
      activeProcesses.delete(run.key);
      if (detectedSessionId) activeProcesses.delete(detectedSessionId);

      // Flush any remaining buffer line
      if (stdoutBuffer && stdoutBuffer.trim()) {
        try {
          runEmit(run, 'claude', JSON.parse(stdoutBuffer.trim()));
        } catch (_) {
          runEmit(run, 'raw', { text: stdoutBuffer.trim() });
        }
      }

      // Save the finished turn to the session index and history
      if (detectedSessionId) {
        const sessions = loadSessions();
        const existing = sessions.find(s => s.id === detectedSessionId);
        if (existing) {
          existing.updatedAt = new Date().toISOString();
          existing.lastPrompt = prompt.slice(0, 45) + (prompt.length > 45 ? '...' : '');
          if (model) existing.model = model;
          saveSessions(sessions);
        }

        saveSessionMessageTurn(detectedSessionId, {
          prompt,
          assistant: turnResultText || turnAssistantText,
          thinking: turnThinkingText,
          tools: Array.from(turnTools.values()),
          stats: turnResultStats,
          timestamp: new Date().toISOString()
        });
      }

      runEmit(run, 'done', {
        exitCode: code,
        sessionId: detectedSessionId,
        turnResult: turnResultText || turnAssistantText
      });
      runFinish(run);
    });

    proc.on('error', err => {
      console.error('[Claude Error]', err);
      runEmit(run, 'error', { message: err.message });
      runFinish(run);
    });

    // A closed browser tab detaches its listener only. The CLI keeps running
    // until it finishes or the user presses Stop.
    return;
  }

  // ----------------------------------------------------
  // API: Reattach to a live run (replays what the browser missed)
  // ----------------------------------------------------
  if (method === 'GET' && pathname.startsWith('/api/sessions/') && pathname.endsWith('/stream')) {
    const id = decodeURIComponent(pathname.slice('/api/sessions/'.length, -'/stream'.length));
    const run = runs.get(id);
    if (!run || run.finished) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'No live run for this session' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    attachRunListener(run, res);
    return;
  }

  // ----------------------------------------------------
  // Static File Serving
  // ----------------------------------------------------
  // Dedicated uploads serving
  if (method === 'GET' && pathname.startsWith('/uploads/')) {
    const fileName = path.basename(pathname);
    const targetPath = path.join(UPLOADS_DIR, fileName);
    if (fs.existsSync(targetPath)) {
      serveStaticFile(res, targetPath);
      return;
    }
  }

  let filePath = pathname === '/' ? '/index.html' : pathname;
  // Look in public folder first
  let localPath = path.join(WORKSPACE_DIR, 'public', filePath);

  if (!fs.existsSync(localPath)) {
    // Fall back to workspace root
    localPath = path.join(WORKSPACE_DIR, filePath);
  }

  // Security check: restrict within workspace
  const resolved = path.resolve(localPath);
  if (!resolved.startsWith(WORKSPACE_DIR)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Access denied' }));
    return;
  }

  serveStaticFile(res, resolved);
});

// Loopback only: this server spawns the claude CLI with tool access, so LAN exposure is RCE.
// For phone/remote access run: tailscale serve --bg --http=3000 http://127.0.0.1:3000
server.listen(PORT, '127.0.0.1', () => {
  const routerUrl = process.env.ANTHROPIC_BASE_URL || `http://localhost:${process.env.OMNIROUTE_PORT || '20128'}`;
  console.log(`\n======================================================`);
  console.log(`🚀 Claude Code Web Studio running at: http://localhost:${PORT}`);
  console.log(`📁 Workspace: ${WORKSPACE_DIR}`);
  console.log(`🌐 Routed via OmniRoute: ${routerUrl}`);
  console.log(`======================================================\n`);
});
