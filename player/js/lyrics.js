// Lyrics for the opt-in theme song. Shared by the player and the CLI.
// Quality rules live here (not in any agent's head): template lyrics are always valid,
// and agent-written lyrics must pass checkLyrics() or we fall back to the template.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function under1000(n) {
  const h = Math.floor(n / 100), r = n % 100, parts = [];
  if (h) parts.push(`${ONES[h]} hundred`);
  if (r) parts.push(r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? `-${ONES[r % 10]}` : ''));
  return parts.join(' ') || 'zero';
}
// Round to something a singer can say: 12480 -> "twelve thousand", 2276 -> "twenty-three hundred",
// 23100400000 -> "twenty-three billion", 41 -> "forty-one".
export function sayNumber(n) {
  n = Math.round(Math.abs(n));
  if (n < 1000) return under1000(n);
  if (n < 10000) { const h = Math.round(n / 100); return h % 10 === 0 ? `${under1000(h / 10)} thousand` : `${under1000(h)} hundred`; }
  for (const [v, w] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]) {
    if (n >= v) { const x = n / v; return `${under1000(x >= 100 ? Math.round(x / 10) * 10 : Math.round(x))} ${w}`; }
  }
  return under1000(n);
}
const hourWords = (h) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : `${ONES[h % 12 || 12]} ${h < 12 ? 'a.m.' : 'p.m.'}`);
const clean = (s) => String(s || '').replace(/[-_.]/g, ' ').replace(/[^\p{L}\p{N} ']/gu, '').trim();

export function templateLyrics(story) {
  const s = story.stats, d = story.derived;
  const project = clean(s.projects?.[0]?.name) || 'my side project';
  const word = clean(s.words?.[0]?.word) || 'again';
  const typo = s.typos?.[0];
  const name = story.personality.name.replace(/^The /, 'the ');
  return [
    '[Verse]',
    `${sayNumber(s.totals.prompts)} prompts and the ${hourWords(d.peak)} glow`,
    `${project} on my mind, never letting go`,
    `I said ${word} a thousand ways, yeah I know`,
    typo ? `Typed ${clean(typo.typo)} for ${clean(typo.fix)} and it still said go` : 'Tool calls running in a row',
    '[Chorus]',
    'This is my year with the machines',
    `${sayNumber(s.totals.activeHours)} hours chasing a thousand dreams`,
    `They call me ${name}, yeah that's me`,
    'This is my AI Wrapped, can you see',
    '[Verse]',
    `${sayNumber(s.pushback?.total || 0)} times I told it no`,
    `Said please ${sayNumber(s.politeness?.please || 0)} times, nice and slow`,
    `${hourWords(d.peak)} again and the screen still bright`,
    'One more prompt and then goodnight',
    '[Chorus]',
    'This is my year with the machines',
    `${sayNumber(s.totals.activeHours)} hours chasing a thousand dreams`,
    `They call me ${name}, yeah that's me`,
    'This is my AI Wrapped, can you see',
    '[Outro]',
    `${sayNumber(s.totals.tokens.total)} tokens later, here we are`,
  ].map((l) => l[0].toUpperCase() + l.slice(1)).join('\n');
}

const TAGS = new Set(['[Intro]', '[Verse]', '[Pre Chorus]', '[Chorus]', '[Bridge]', '[Hook]', '[Outro]']);
const syllables = (w) => Math.max(1, (w.toLowerCase().replace(/e\b/, '').match(/[aeiouy]+/g) || []).length);

// Returns { ok, problems[] }. Rules keep MiniMax-style vocal models in their sweet spot.
export function checkLyrics(text) {
  const problems = [];
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const tags = lines.filter((l) => l.startsWith('['));
  const sung = lines.filter((l) => !l.startsWith('['));
  if (tags.some((t) => !TAGS.has(t))) problems.push('unknown section tag (use [Verse], [Chorus], [Bridge], [Outro])');
  if (!tags.includes('[Chorus]')) problems.push('needs a [Chorus]');
  if (tags.filter((t) => t === '[Verse]').length < 1) problems.push('needs at least one [Verse]');
  if (sung.length < 12 || sung.length > 22) problems.push(`needs 12-22 sung lines (has ${sung.length}); longer songs outrun the video`);
  if (/\d/.test(text)) problems.push('no digits: spell numbers out and round them ("twelve thousand")');
  if (/https?:|www\.|@|#|[{}<>_/\\|*]/.test(text)) problems.push('no links, handles, hashtags, code or markdown');
  if (text.length > 1100) problems.push("max 1100 characters");
  sung.forEach((l, i) => { const n = l.split(/\s+/).reduce((a, w) => a + syllables(w), 0); if (n < 4 || n > 16) problems.push(`line ${i + 1} has ${n} syllables (keep 5-14)`); });
  return { ok: problems.length === 0, problems };
}

export function lyricsFor(story) {
  if (story.lyrics) { const c = checkLyrics(story.lyrics); if (c.ok) return story.lyrics; console.warn('custom lyrics rejected:', c.problems); }
  return templateLyrics(story);
}
