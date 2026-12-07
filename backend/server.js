// Claim in a Clip backend. Holds the OpenAI key; the browser/iOS app only ever gets
// short-lived client secrets. The permanent key is never sent to a client or logged.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const FLOW = require('./flow');
const P = require('./prompts');

const {
  OPENAI_API_KEY, OPENAI_REALTIME_MODEL = 'gpt-realtime-2.1', OPENAI_REALTIME_VOICE = 'marin',
  DEMO_ACCESS_TOKEN, PORT = 8787, SESSION_MAX_SECONDS = '900', RATE_LIMIT_PER_MIN = '20', ALLOWED_ORIGIN = '',
} = process.env;

if (!OPENAI_API_KEY) { console.error('OPENAI_API_KEY is empty. Add it to backend/.env'); process.exit(1); }
if (!DEMO_ACCESS_TOKEN) { console.error('DEMO_ACCESS_TOKEN is empty. Add it to backend/.env'); process.exit(1); }

const FRONTEND = path.join(__dirname, '..', 'frontend');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.otf': 'font/otf', '.png': 'image/png', '.svg': 'image/svg+xml' };

const hits = new Map(); // ip -> [timestamps]
function rateLimited(ip) {
  const now = Date.now(), win = (hits.get(ip) || []).filter(t => now - t < 60000);
  win.push(now); hits.set(ip, win);
  return win.length > Number(RATE_LIMIT_PER_MIN);
}
function authed(req) {
  const a = Buffer.from(String(req.headers['x-demo-token'] || '')), b = Buffer.from(DEMO_ACCESS_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function readJson(req) {
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 16384) break; }
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
function send(res, code, body) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }

async function createClientSecret(language, name, returning) {
  const code = 'auto'; // every call opens in English; the app locks the language from the customer's first words
  const session = {
    type: 'realtime', model: OPENAI_REALTIME_MODEL, instructions: P.buildInstructions(code === 'auto' ? null : code, name, returning),
    tools: P.TOOLS, tool_choice: 'auto',
    audio: {
      input: {
        transcription: { model: 'gpt-4o-transcribe', prompt: P.TRANSCRIBE_PROMPT },
        // server_vad with a high threshold: only a loud, close voice (the customer holding the phone) triggers a turn.
        // Background chatter, TV and distant people stay below it, which stops the jittery false triggers.
        // create_response is false until the app has detected the customer's language from their first words, then the app turns it on.
        turn_detection: { type: 'server_vad', threshold: 0.8, prefix_padding_ms: 300, silence_duration_ms: 750, create_response: false, interrupt_response: true },
        noise_reduction: { type: 'near_field' },
      },
      output: { voice: OPENAI_REALTIME_VOICE },
    },
  };
  if (process.env.OPENAI_REALTIME_REASONING) session.reasoning = { effort: process.env.OPENAI_REALTIME_REASONING };
  const r = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST', headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ expires_after: { anchor: 'created_at', seconds: 120 }, session }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('openai_error'); e.status = r.status; e.detail = data?.error?.message || 'unknown'; throw e; }
  return { secret: data, opening: P.openingLine(code, name, returning), language: code };
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => { console.error('request failed:', e.message); if (!res.headersSent) send(res, 500, { error: 'server_error' }); else res.end(); });
});

async function handle(req, res) {
  if (ALLOWED_ORIGIN) {
    res.setHeader('access-control-allow-origin', ALLOWED_ORIGIN);
    res.setHeader('access-control-allow-headers', 'content-type,x-demo-token');
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/health') return send(res, 200, { ok: true, model: OPENAI_REALTIME_MODEL, voice: OPENAI_REALTIME_VOICE });

  if (url.pathname === '/api/realtime/session' && req.method === 'POST') {
    if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
    if (rateLimited(req.socket.remoteAddress)) return send(res, 429, { error: 'rate_limited' });
    try {
      const body = await readJson(req);
      const ret = body.returning && typeof body.returning === 'object' ? { claim_id: body.returning.claim_id, incident: body.returning.incident, vehicle: body.returning.vehicle, settlement: body.returning.settlement } : null;
      const out = await createClientSecret(String(body.language || 'auto'), body.name, ret);
      return send(res, 200, { client_secret: out.secret.value, expires_at: out.secret.expires_at, model: OPENAI_REALTIME_MODEL,
        max_seconds: Number(SESSION_MAX_SECONDS), opening: out.opening, language: out.language, dead_air_note: P.DEAD_AIR_NOTE, transcribe_prompt: P.TRANSCRIBE_PROMPT, instructions: P.allInstructions(body.name, ret),
        langs: Object.fromEntries(Object.entries(P.LANGS).map(([k, v]) => [k, { tag: v.tag, name: v.name }])) });
    } catch (e) {
      console.error('session create failed:', e.status || '', e.detail || e.message);
      return send(res, 502, { error: 'upstream_failed', status: e.status || null, detail: e.detail || null });
    }
  }

  // Every model tool call and every on-screen upload goes through the claim decision engine.
  if (url.pathname === '/api/claim/tool' && req.method === 'POST') {
    if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
    const body = await readJson(req);
    const name = String(body.name || '');
    const r = name === 'document_uploaded'
      ? FLOW.documentUploaded(body.state, String((body.args || {}).document || ''))
      : name === 'vehicle_added' ? FLOW.vehicleAdded(body.state, body.args || {})
      : FLOW.applyTool(body.state, name, body.args || {});
    return send(res, 200, r);
  }

  // Static frontend (same origin, so a phone can load everything from one URL).
  if (req.method === 'GET') {
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = path.normalize(path.join(FRONTEND, rel));
    if (file.startsWith(FRONTEND + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      return fs.createReadStream(file).pipe(res);
    }
  }
  send(res, 404, { error: 'not_found' });
}

server.listen(PORT, () => console.log(`Backend on http://localhost:${PORT}`));
