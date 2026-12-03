// Theme-song requests. Every style word is fixed here, so no client can turn this into a general
// music generator: clients send only lyrics (or lyric lines with section lengths) and a mood id.
//
// Default engine "minimax": MiniMax Music v2.6 ($0.15 flat) + speech-to-text word timings
// (~$0.03/min). The player re-times the slides to the song (player/js/align.js).
// Optional engine "elevenlabs" (SONG_ENGINE var): ElevenLabs Music v2.5 composition plan, exact
// section lengths from the video timeline, $0.60/min.
export const MINIMAX_MODEL = 'fal-ai/minimax-music/v2.6';
export const STT_MODEL = 'fal-ai/elevenlabs/speech-to-text';
export const MINIMAX_COST = 0.22; // song 0.15 + transcript of up to ~2.5 min, plus margin
export const SONG_MODEL = 'elevenlabs/music/v2.5';
export const USD_PER_MIN = 0.6;

const MOODS = {
  'warm-house': 'Warm melodic house, 112 BPM, nostalgic year-in-review mood, Rhodes chords, soft pads, catchy vocal hook, uplifting',
  'glossy-pop': 'Glossy upbeat synth-pop, 118 BPM, catchy lead vocal, bright synths, punchy drums, celebratory and playful',
  'night-drive': 'Cinematic night-drive synthwave, 100 BPM, dreamy lead vocal, shimmering pads, deep bass, late-night city glow',
  'cheeky-funk': 'Playful indie funk, 105 BPM, cheeky lead vocal, slap bass, handclaps, wah guitar, witty and fun',
  'lofi-rap': 'Laid-back lo-fi hip hop, 90 BPM, smooth rap verse with a sung hook, dusty drums, mellow keys, witty and warm',
};
const TAIL = ', radio edit, short intro, vocals come in early, tight arrangement';

export function cleanLyrics(s) {
  return String(s || '')
    .replace(/https?:\/\/\S+/g, '').replace(/[^\p{L}\p{Zs}\n\[\]',.!?-]/gu, '')
    .split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 32).join('\n').slice(0, 1100);
}
export function buildMinimax(mood, lyrics) {
  const clean = cleanLyrics(lyrics);
  if (clean.replace(/\[[^\]]*\]/g, '').length < 40) throw new Error('lyrics too short');
  return { prompt: MOODS[typeof mood === 'string' && Object.hasOwn(MOODS, mood) ? mood : 'glossy-pop'] + TAIL, lyrics: clean, is_instrumental: false };
}

const STYLES = {
  'warm-house': ['warm melodic house', '112 bpm', 'Rhodes chords', 'soft pads', 'catchy lead vocal', 'uplifting'],
  'glossy-pop': ['glossy synth-pop', '118 bpm', 'catchy lead vocal', 'bright synths', 'punchy drums', 'celebratory'],
  'night-drive': ['cinematic synthwave', '100 bpm', 'dreamy lead vocal', 'shimmering pads', 'deep bass', 'late-night glow'],
  'cheeky-funk': ['playful indie funk', '105 bpm', 'cheeky lead vocal', 'slap bass', 'handclaps', 'wah guitar'],
  'lofi-rap': ['lo-fi hip hop', '90 bpm', 'smooth rap verses', 'sung hook', 'dusty drums', 'mellow keys'],
};
const LOCAL = {
  Intro: { pos: ['short instrumental pickup', 'establish the groove'], neg: ['vocals', 'long intro'] },
  Verse: { pos: ['lead vocal sings every line', 'clear diction'], neg: ['instrumental break'] },
  Chorus: { pos: ['big catchy chorus', 'full energy', 'clear diction'], neg: [] },
  Bridge: { pos: ['lifted bridge', 'clear diction'], neg: [] },
  Outro: { pos: ['final line then a clean ending', 'final chord rings out'], neg: ['fade in'] },
};
const TAGS = new Set(Object.keys(LOCAL));
const clean = (l) => String(l).replace(/[^\p{L}\p{Zs}',.!?-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80);

// sections: [{ tag, lines: [..], ms }]. Returns { input, seconds } or throws a short message.
export function buildSong(mood, sections) {
  const style = STYLES[typeof mood === 'string' && Object.hasOwn(STYLES, mood) ? mood : 'glossy-pop'];
  if (!Array.isArray(sections) || sections.length < 3 || sections.length > 10) throw new Error('bad plan');
  let ms = 0, chars = 0;
  const chunks = sections.map((s, i) => {
    if (!s || typeof s !== 'object') throw new Error('bad plan');
    const tag = TAGS.has(s.tag) ? s.tag : 'Verse';
    const lines = (Array.isArray(s.lines) ? s.lines : []).slice(0, 8).map(clean).filter(Boolean);
    const d = Math.round(Number(s.ms));
    if (!(d >= 3000 && d <= 60000)) throw new Error('bad section length');
    ms += d; chars += lines.join('').length;
    const first = i === 1 ? ['vocals start on the first beat'] : [];
    return {
      text: `[${tag}]${lines.length ? `\n${lines.join('\n')}` : ''}`, duration_ms: d,
      positive_styles: [...(i === 0 ? [...style, 'great production quality'] : []), ...LOCAL[tag].pos, ...first],
      negative_styles: LOCAL[tag].neg,
    };
  });
  if (ms < 20000 || ms > 110000) throw new Error('song must be 20-110 seconds');
  if (chars < 40 || chars > 1100) throw new Error('lyrics too short or too long');
  return { input: { composition_plan: { chunks }, output_format: 'mp3_44100_128' }, seconds: ms / 1000 };
}
