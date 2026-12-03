// Fits the video to a generated theme song. The song model picks its own length and intro, so we
// transcribe it (word timings), find where the lyrics land, and stretch or tighten groups of slides
// so the first sung line hits the Prompts slide, the last chorus hits the personality teaser and
// the outro plays over the summary card. Close to the beat, not sample-exact, by design.

export function parseSections(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const l = raw.trim(); if (!l) continue;
    if (l.startsWith('[')) out.push({ tag: l.replace(/[[\]]/g, ''), lines: [] });
    else if (out.length) out.at(-1).lines.push(l);
  }
  return out.filter((s) => s.lines.length);
}

const NUMBER_WORDS = new Set('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion am pm'.split(' '));
const norm = (w) => String(w).toLowerCase().replace(/[^a-z]/g, '');
const tokens = (line) => line.split(/[\s-]+/).map(norm).filter((t) => t && !NUMBER_WORDS.has(t));

// Ad-libs the song model adds ("ooh ooh", "yeah") are not lyrics: drop them before matching.
const FILLER = /^(o+h*|a+h+|u+h+|m+|h?m+|la+|na+|da+|yeah|yea|ye|hey|woo+|whoa|wo+)$/;

// words: [[text, start, end], ...] from speech-to-text. Returns song-time anchors in seconds.
// name: the personality name ("Token Whale"); the last-chorus line that sings it becomes `reveal`.
export function alignSong(lyrics, words, name = '') {
  words = (words || []).filter((w) => !FILLER.test(norm(w[0])));
  if (!words.length) return null;
  const T = words.map((w) => norm(w[0]));
  const lines = [];
  parseSections(lyrics).forEach((s, si) => s.lines.forEach((text, li) => lines.push({ si, li, tag: s.tag, text, n: text.split(/\s+/).length })));
  const total = lines.reduce((a, l) => a + l.n, 0);
  let cum = 0; for (const l of lines) { l.est = Math.round((cum / total) * (T.length - 1)); cum += l.n; }
  // Best spot near the proportional estimate where the line's first words appear in order.
  const find = (l) => {
    const tk = tokens(l.text).slice(0, 4); let best = l.est, bs = -1;
    if (!tk.length) return best;
    for (let j = Math.max(0, l.est - 18); j <= Math.min(T.length - 1, l.est + 18); j++) {
      const lim = Math.min(T.length, j + 7); let k = 0, p = j;
      for (const t of tk) { let q = p; while (q < lim && T[q] !== t) q++; if (q < lim) { k++; p = q + 1; } }
      const sc = k + (T[j] === tk[0] ? 0.5 : 0) - Math.abs(j - l.est) * 0.03;
      if (k >= Math.min(2, tk.length) && sc > bs) { bs = sc; best = j; }
    }
    // Lines that open with a number ("Twenty-three billion tokens") start on the digits before the match.
    if (NUMBER_WORDS.has(norm(l.text.split(/[\s-]+/)[0]))) while (best > 0 && (T[best - 1] === '' || NUMBER_WORDS.has(T[best - 1]))) best--;
    return best;
  };
  const at = (i) => words[Math.max(0, Math.min(words.length - 1, i))][1];
  const secStart = (si) => { const l = lines.find((x) => x.si === si && x.li === 0); return l ? at(find(l)) : null; };
  const nSec = Math.max(...lines.map((l) => l.si)) + 1;
  const chorusIdx = lines.filter((l) => l.tag === 'Chorus' && l.li === 0).map((l) => l.si);
  const lastChorus = chorusIdx.length ? secStart(chorusIdx.at(-1)) : null;
  const outro = nSec > 1 ? secStart(nSec - 1) : null;
  // The personality reveal lands on the last-chorus line that sings the personality's name.
  let reveal = null;
  const key = tokens(String(name).replace(/^the\s+/i, ''));
  if (key.length && chorusIdx.length) {
    const l = lines.find((x) => x.si === chorusIdx.at(-1) && key.every((k) => tokens(x.text).includes(k)));
    if (l) reveal = at(find(l));
  }
  const first = lines.length ? at(find(lines[0])) : words[0][1]; // falls back to the first real word
  return { first, lastChorus, reveal, outro, end: words.at(-1)[2] };
}

// How much a group of slides may stretch or squeeze before it looks wrong.
export const FIT_RANGE = [0.6, 1.6];
// Seconds of sung song the default video wants (first line -> end of outro). The Worker compares this
// with the generated song and retries once if the song is far off.
export function sungTarget(defaultStarts, slides) {
  const i = (id) => slides.findIndex((s) => s.id === id);
  const p = defaultStarts[i('prompts')] ?? 9, s = defaultStarts[i('summary')] ?? defaultStarts.at(-1);
  return s - p + 4;
}
