// Clue Board — quiz-show game server.
// Serves the game page and relays live state between the host, the TV board and player buzzers.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.MODEL || 'claude-sonnet-5-5';

// index.html can sit next to server.js or inside a public/ folder
const pagePath = [path.join(__dirname, 'index.html'), path.join(__dirname, 'public', 'index.html')].find(p => fs.existsSync(p));
if (!pagePath) { console.error('index.html not found next to server.js'); process.exit(1); }
const page = fs.readFileSync(pagePath);

function json(res, obj, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// ---------- optional: write a themed board with Claude ----------
const genLog = new Map(); // ip -> last request time
let genHour = { start: Date.now(), n: 0 };
function genPrompt(theme) {
  return `You are writing the clues for a TV-style quiz show game in the answer-and-question format (the host reads a clue; contestants reply with the response).
Overall show theme: "${theme.replace(/"/g, "'")}"
Treat the theme LOOSELY: it is a mood and a starting point, not a strict rule. Categories should feel connected to the theme in spirit, through wordplay, associations, adjacent topics or broad interpretations, and the board should still have variety (mix of history, science, pop culture, language, geography and so on where it fits). Not every clue has to be strictly on theme. Give categories short, playful names (max 28 characters).
Write 2 rounds, each with 6 categories of 5 clues, ordered from level 1 to level 5. Then one final-round clue.
DIFFICULTY (players are a mix of smart 13-year-olds and adults; calibrate carefully):
- Level 1: easy but not trivial for a 13-year-old. Most 13-year-olds get it after a moment's thought. Never baby questions like "how many legs does a dog have".
- Level 2: most 13-year-olds and nearly all adults get it.
- Level 3: about half of the room gets it; an average adult knows it.
- Level 4: harder; a well-read adult or a keen 13-year-old gets it.
- Level 5: hard but not impossible. A sharp player can get it, often by reasoning from a hint in the clue. No obscure trivia, exact dates or long names nobody could guess.
Round 2 uses the same scale, nudged a little harder at each level. The final clue is level 5: hard but fair, with a hint that rewards thinking.
Write lively clues that give a helpful hook (a detail, wordplay or a "this…" pointer) rather than dry definitions. Keep content family-friendly.
Rules: every fact must be accurate and unambiguous with a single clear correct response. Clues are statements (max 180 characters) and must not contain their own response. Every response must be phrased as a question, game-show style, with the right question word and article: "What is Japan?", "Who is Marie Curie?", "What are the Pyramids?", "What is a palindrome?". Keep responses short (max 8 words including the question words).
Return ONLY JSON, no other text, in exactly this shape:
{"r1":[{"n":"Category","q":[{"q":"clue","a":"response"}, ...5 items]}, ...6 categories],"r2":[...same...],"fin":{"cat":"Category","q":"clue","a":"response"}}`;
}
async function generate(req, res) {
  if (!API_KEY) return json(res, { error: 'Theme boards are turned off on this server (no API key set).' }, 400);
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  if (now - (genLog.get(ip) || 0) < 20000) return json(res, { error: 'Please wait a few seconds before writing another board.' }, 429);
  if (now - genHour.start > 3600000) genHour = { start: now, n: 0 };
  if (genHour.n >= 30) return json(res, { error: 'Too many boards written this hour. Try again later.' }, 429);
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 2000) return json(res, { error: 'Too long' }, 413); }
  let theme = '';
  try { theme = String(JSON.parse(body).theme || '').trim().slice(0, 120); } catch (e) {}
  if (!theme) return json(res, { error: 'Type a theme first.' }, 400);
  genLog.set(ip, now); genHour.n++;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 12000, messages: [{ role: 'user', content: genPrompt(theme) }] }),
    });
    const j = await r.json();
    if (!r.ok) return json(res, { error: 'Claude API error: ' + ((j.error && j.error.message) || r.status) }, 502);
    const text = (j.content || []).map(c => c.text || '').join('');
    json(res, { text });
  } catch (e) {
    json(res, { error: "Couldn't reach the Claude API." }, 502);
  }
}

// ---------- http ----------
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(page);
  }
  if (req.method === 'GET' && url === '/api/config') return json(res, { gen: !!API_KEY });
  if (req.method === 'POST' && url === '/api/generate') return generate(req, res);
  if (url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  res.writeHead(404); res.end('Not found');
});

// ---------- live rooms ----------
// Each game code is a room. Every connection has a small "presence" object
// (host: the public game state; players: name and buzz). Any change is sent to
// everyone in the room as the full list of peers.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const rooms = new Map();
let seq = 0;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

function schedule(code) {
  const room = rooms.get(code);
  if (!room || room.pending) return;
  room.pending = setTimeout(() => {
    room.pending = null;
    const peers = [...room.clients].map(c => ({ peer: c.id, presence: c.pres, updatedAt: c.at }));
    const msg = JSON.stringify({ t: 'peers', peers });
    for (const c of room.clients) if (c.readyState === 1) c.send(msg);
  }, 15);
}
function leave(ws) {
  const code = ws.room;
  if (!code) return;
  const room = rooms.get(code);
  ws.room = null;
  if (!room) return;
  room.clients.delete(ws);
  if (!room.clients.size) { clearTimeout(room.pending); rooms.delete(code); }
  else schedule(code);
}

wss.on('connection', ws => {
  ws.id = (++seq).toString(36) + Math.random().toString(36).slice(2, 7);
  ws.room = null; ws.pres = {}; ws.at = Date.now(); ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', buf => {
    let m;
    try { m = JSON.parse(buf); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join' && typeof m.code === 'string' && /^[a-z0-9][a-z0-9_.-]{0,47}$/.test(m.code)) {
      leave(ws);
      if (!rooms.has(m.code)) {
        if (rooms.size > 500) return;
        rooms.set(m.code, { clients: new Set(), pending: null });
      }
      const room = rooms.get(m.code);
      if (room.clients.size >= 60) return;
      ws.room = m.code; ws.pres = {}; ws.at = Date.now();
      room.clients.add(ws);
      ws.send(JSON.stringify({ t: 'hello', peer: ws.id }));
      schedule(m.code);
    } else if (m.t === 'p' && ws.room && m.patch && typeof m.patch === 'object' && !Array.isArray(m.patch)) {
      const next = Object.assign({}, ws.pres);
      for (const [k, v] of Object.entries(m.patch)) {
        if (!KEY_RE.test(k) || k === '__proto__') continue;
        if (v === null) delete next[k]; else next[k] = v;
      }
      if (JSON.stringify(next).length > 12000) return;
      ws.pres = next; ws.at = Date.now();
      schedule(ws.room);
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    try { ws.ping(); } catch (e) {}
  }
}, 25000);

server.listen(PORT, () => console.log(`Clue Board running on http://localhost:${PORT}`));
