// Your AI Wrapped: fal proxy.
// - The fal key lives only in this Worker's secrets (FAL_KEY). It is never sent to browsers.
// - Only two fixed jobs exist: a theme song (MiniMax Music) and an "aura" portrait (Muse Image).
//   The server builds every fal request itself; clients only pick from fixed options and send short lyrics.
// - A Durable Object keeps an exact running total: a hard global budget (BUDGET_USD) and a lifetime
//   allowance per visitor (PER_VISITOR_USD). When the budget is gone, the feature switches itself off.
// - Nothing about the request content is logged or stored. Visitors are counted by a salted hash of their IP.
import { DurableObject } from 'cloudflare:workers';
import { SONG_MODEL, USD_PER_MIN, buildSong, MINIMAX_MODEL, MINIMAX_COST, STT_MODEL, buildMinimax } from './song.js';

const IMAGE_MODEL = 'meta/muse-image/text-to-image';
// Aura is a flat price; a song is priced by its length (list price plus 5%).
const COST = { aura: 0.02 };
const songCost = (seconds) => Math.round((seconds / 60) * USD_PER_MIN * 1.05 * 1000) / 1000;

const LOOKS = {
  paper: 'on a warm off-white paper background, soft airbrushed gradients in peach, butter yellow and rose, visible film grain',
  midnight: 'on a deep black background, glowing neon gradients in violet, electric blue and magenta, cinematic bloom, visible grain',
  riso: 'risograph print style on cream paper, two-ink halftone in fluorescent pink and blue, slight misregistration, bold and graphic',
};
const PERSONAS = ['night-owl', 'early-bird', 'polite', 'drill-sergeant', 'delegator', 'token-whale', 'marathoner', 'speedrunner', 'novelist', 'weekend-warrior', 'polyglot', 'shipper'];
const PERSONA_HINT = {
  'night-owl': 'a sleepy-eyed owl-like spirit holding a tiny glowing laptop under the moon',
  'early-bird': 'a cheerful bird-like spirit sipping coffee at sunrise',
  polite: 'a gentle spirit bowing politely with a tiny top hat',
  'drill-sergeant': 'a stern but lovable spirit with a whistle and a clipboard',
  delegator: 'a calm spirit conducting a swarm of tiny glowing helper orbs',
  'token-whale': 'a majestic whale-like spirit swimming through streams of glowing letters',
  marathoner: 'a determined spirit running with a glowing headband',
  speedrunner: 'a blurry fast spirit leaving motion trails',
  novelist: 'a dreamy spirit with an enormous scroll of text',
  'weekend-warrior': 'a spirit in sunglasses coding on a beach towel',
  polyglot: 'a spirit with three friendly faces each speaking a different language',
  shipper: 'a spirit happily launching tiny paper boats full of code',
};

export class Budget extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS spend (k TEXT PRIMARY KEY, usd REAL NOT NULL)');
    });
  }
  // Atomically reserve `usd` for `visitor` (sync SQL, no await between read and write: no races).
  // Three caps: lifetime global budget, a rolling per-hour global budget (so a drain can't happen all
  // at once even with rotating addresses), and a lifetime per-visitor allowance.
  reserve(visitor, usd, globalCap, perVisitor, hourCap) {
    const hour = `__hour__${Math.floor(Date.now() / 3.6e6)}`;
    const total = this.get('__total__'), mine = this.get(visitor), inHour = this.get(hour);
    if (total + usd > globalCap) return { ok: false, reason: 'budget' };
    if (inHour + usd > hourCap) return { ok: false, reason: 'busy' };
    if (mine + usd > perVisitor) return { ok: false, reason: 'visitor' };
    this.put('__total__', total + usd); this.put(visitor, mine + usd); this.put(hour, inHour + usd);
    return { ok: true, hour };
  }
  refund(visitor, usd, hour) {
    this.put('__total__', Math.max(0, this.get('__total__') - usd));
    const mine = Math.max(0, this.get(visitor) - usd);
    if (mine > 0) this.put(visitor, mine); else this.ctx.storage.sql.exec('DELETE FROM spend WHERE k = ?', visitor);
    if (hour) this.put(hour, Math.max(0, this.get(hour) - usd));
  }
  status(globalCap, hourCap, need) {
    const hour = `__hour__${Math.floor(Date.now() / 3.6e6)}`;
    return { open: this.get('__total__') + need <= globalCap && this.get(hour) + need <= hourCap };
  }
  get(k) { return this.ctx.storage.sql.exec('SELECT usd FROM spend WHERE k = ?', k).toArray()[0]?.usd || 0; }
  put(k, v) { this.ctx.storage.sql.exec('INSERT INTO spend (k, usd) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET usd = excluded.usd', k, v); }
}

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Expose-Headers': 'X-Song-Words', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : null;
}
const json = (obj, status, h, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...extra, ...h } });
const pick = (map, key, fallback) => (typeof key === 'string' && Object.hasOwn(map, key) ? key : fallback);

// A visitor is a salted hash of their IPv4 address, or of their IPv6 /64 (one household or server
// gets a whole /64, so hashing full IPv6 addresses would hand out unlimited allowances).
async function visitorId(req, env) {
  let ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  if (ip.includes(':')) {
    const [head, tail = ''] = ip.split('::');
    const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
    const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
    ip = full.slice(0, 4).map((x) => x.padStart(4, '0')).join(':') + '::/64';
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.SALT}|${ip}`));
  return [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const TIMEOUT_MS = 170000;
async function falRun(env, model, input) {
  const r = await fetch(`https://fal.run/${model}`, { method: 'POST', headers: { Authorization: `Key ${env.FAL_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`fal ${r.status}`);
  return r.json();
}
const fileUrl = (out) => { const f = out.audio || (out.images && out.images[0]) || out.image; if (!f?.url) throw new Error('fal: no output'); return f.url; };
async function fetchMedia(url) { const m = await fetch(url, { signal: AbortSignal.timeout(60000) }); if (!m.ok) throw new Error('fal media'); return m; }

// Compact word timings: "word|start|end;..." in centiseconds, at most 400 words (a few KB).
const packWords = (words) => words.slice(0, 400).map(([w, s, e]) => `${w.replace(/[|;]/g, '')}|${Math.round(s * 100)}|${Math.round(e * 100)}`).join(';');

// MiniMax song + word timings. Retries once (if allowed) when the sung part is far from the length
// the video wants, and keeps whichever take fits better. A failed retry never loses the first take.
async function minimaxSong(env, input, target, reserveMore, refundOne) {
  let best = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt && !(await reserveMore())) break;
    let url;
    try { url = fileUrl(await falRun(env, MINIMAX_MODEL, input)); }
    catch (e) { if (!best) throw e; await refundOne(); break; }
    let words = [];
    try {
      const stt = await falRun(env, STT_MODEL, { audio_url: url, tag_audio_events: false });
      words = (stt.words || []).filter((w) => w.type === 'word').map((w) => [String(w.text).slice(0, 24), +w.start || 0, +w.end || 0]);
    } catch { /* no timings: the player keeps its default pacing */ }
    const sung = words.length ? words.at(-1)[2] - words[0][1] : 0;
    const off = target > 0 && sung > 0 ? Math.abs(Math.log(sung / target)) : 0;
    if (!best || off < best.off) best = { url, words, off };
    if (!target || off < Math.log(1.4)) break; // within ~40%: the player can fit it
  }
  return best;
}

async function readBody(req, max) {
  const reader = req.body?.getReader(); if (!reader) return null;
  const chunks = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > max) { reader.cancel(); throw new Error('too large'); } chunks.push(value); }
  const all = new Uint8Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(all));
}

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: h ? 204 : 403, headers: h || {} });
    if (!h) return json({ error: 'origin not allowed' }, 403, {});
    if (env.ENABLED !== 'true') return json({ error: 'paused' }, 503, h);
    const url = new URL(req.url);
    const stub = env.BUDGET.get(env.BUDGET.idFromName('global'));
    // Fail closed on any missing or malformed setting: a NaN cap would otherwise mean no cap at all.
    const cap = Number(env.BUDGET_USD), per = Number(env.PER_VISITOR_USD), hourCap = Number(env.HOURLY_USD);
    if (![cap, per, hourCap].every((x) => Number.isFinite(x) && x > 0) || !env.SALT || !env.FAL_KEY) return json({ error: 'paused' }, 503, h);
    const songPrice = env.SONG_ENGINE === 'elevenlabs' ? songCost(100) : MINIMAX_COST;

    if (url.pathname === '/status' && req.method === 'GET') return json(await stub.status(cap, hourCap, songPrice), 200, h, { 'Cache-Control': 'public, max-age=30' });

    if ((url.pathname === '/song' || url.pathname === '/aura') && req.method === 'POST') {
      let body; try { body = await readBody(req, 8192); } catch (e) { return json({ error: e.message === 'too large' ? 'too large' : 'bad json' }, e.message === 'too large' ? 413 : 400, h); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'bad json' }, 400, h);
      const kind = url.pathname.slice(1);
      let model, input, cost;
      if (kind === 'song') {
        try {
          if (env.SONG_ENGINE === 'elevenlabs') { const song = buildSong(body.mood, body.sections); model = SONG_MODEL; input = song.input; cost = songCost(song.seconds); }
          else { model = MINIMAX_MODEL; input = buildMinimax(body.mood, body.lyrics); cost = MINIMAX_COST; }
        } catch (e) { return json({ error: e.message }, 400, h); }
      } else {
        cost = COST.aura;
        const persona = PERSONAS.includes(body.persona) ? body.persona : 'night-owl';
        const look = pick(LOOKS, body.look, 'paper');
        model = IMAGE_MODEL;
        input = { prompt: `A cute, characterful airbrushed mascot illustration: ${PERSONA_HINT[persona]}. Soft multi-stop gradients, grainy dissolving edges, glowing white eyes and highlights, centered, generous empty space around it, ${LOOKS[look]}. No text, no letters, no logos.`, aspect_ratio: '1:1', num_images: 1, output_format: 'png' };
      }
      const visitor = await visitorId(req, env);
      const r = await stub.reserve(visitor, cost, cap, per, hourCap);
      const busy = { budget: 'The free credits for this feature are used up. Thanks for the love!', busy: 'Lots of people are making songs right now. Please try again in an hour.', visitor: 'You have used your free allowance for this feature.' };
      if (!r.ok) return json({ error: busy[r.reason] }, 429, h);
      const holds = [r.hour];
      try {
        let url, extra = {};
        if (model === MINIMAX_MODEL) {
          const target = Math.max(0, Math.min(200, Number(body.target) || 0));
          const more = async () => { const x = await stub.reserve(visitor, cost, cap, per, hourCap); if (x.ok) holds.push(x.hour); return x.ok; };
          const less = async () => { await stub.refund(visitor, cost, holds.pop()); };
          const song = await minimaxSong(env, input, target, more, less);
          url = song.url; extra = { 'X-Song-Words': encodeURIComponent(packWords(song.words)) };
        } else url = fileUrl(await falRun(env, model, input));
        const media = await fetchMedia(url);
        return new Response(media.body, { status: 200, headers: { 'Content-Type': media.headers.get('Content-Type') || (kind === 'song' ? 'audio/mpeg' : 'image/png'), 'Cache-Control': 'no-store', ...extra, ...h } });
      } catch (e) {
        for (const hour of holds) await stub.refund(visitor, cost, hour);
        return json({ error: 'generation failed, please try again' }, 502, h);
      }
    }
    return json({ error: 'not found' }, 404, h);
  },
};
