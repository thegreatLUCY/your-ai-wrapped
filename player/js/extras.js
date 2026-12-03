// Optional live extras through the maintainer's fal proxy (opt-in, capped).
// Only the lyrics (or a personality id + look) are sent; never logs, chats or raw stats.
import { lyricsFor } from './lyrics.js';
import { songPlan } from './songplan.js';
import { alignSong, sungTarget } from './align.js';
import { timeline } from './timing.js';

export const PROXY = window.__FAL_PROXY || 'https://your-ai-wrapped-fal.lucydm.workers.dev';

export function makeLyrics(story) { return lyricsFor(story); }

export const SONG_MOOD = { paper: 'warm-house', midnight: 'night-drive', riso: 'cheeky-funk' };

async function post(path, body) {
  const r = await fetch(`${PROXY}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { let msg = `Request failed (${r.status})`; try { msg = (await r.json()).error || msg; } catch {} throw new Error(msg); }
  return r;
}

export async function proxyStatus() {
  try { const r = await fetch(`${PROXY}/status`); return r.ok ? r.json() : { open: false }; } catch { return { open: false }; }
}
// Sends only the lyrics, a mood id and how many seconds of singing the video wants. The Worker
// returns the song plus word timings, and the player re-times the slides to it (align.js).
// (sections are only used if the Worker runs the optional ElevenLabs engine.)
export async function requestSong(story) {
  story.songMood = story.songMood || SONG_MOOD[story.look];
  const lyrics = makeLyrics(story);
  const base = timeline({ ...story, themeAlign: null });
  const r = await post('/song', { mood: story.songMood, lyrics, target: Math.round(sungTarget(base.starts, base.slides)), sections: songPlan(story, lyrics).chunks });
  // "word|startCs|endCs;..." -> [[word, start, end], ...]
  let words = null;
  try { words = decodeURIComponent(r.headers.get('X-Song-Words') || '').split(';').filter(Boolean).map((x) => { const [w, s, e] = x.split('|'); return [w, s / 100, e / 100]; }); } catch {}
  return { url: URL.createObjectURL(await r.blob()), words, align: words?.length ? alignSong(lyrics, words, story.personality?.name) : null };
}
export async function requestAura(story) {
  const blob = await (await post('/aura', { persona: story.personality.id, look: story.look })).blob();
  const img = new Image(); img.src = URL.createObjectURL(blob); await img.decode(); return img;
}
