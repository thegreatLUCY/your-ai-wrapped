// Slide timing, shared by the renderer (browser) and the CLI.
export const MUSIC = {
  'warm-house': { bpm: 112 }, 'glossy-pop': { bpm: 118 }, 'night-drive': { bpm: 100 },
  'cheeky-funk': { bpm: 105 }, 'melodic-house': { bpm: 112 }, 'lofi-rap': { bpm: 90 },
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Default: slide lengths snapped to whole 2-beat units so every cut lands on the beat.
// With story.themeAlign (from align.js) the slides are re-timed in three groups so the video
// follows the theme song: title cards -> first sung line, numbers -> last chorus, the reveal -> the
// chorus line that sings the personality's name, summary -> outro.
export function timeline(story) {
  const bpm = (MUSIC[story.songMood || story.music] || { bpm: 110 }).bpm, unit = (60 / bpm) * 2;
  const pace = story.pace || 0.86;
  let slides = story.slides.map((s) => ({ ...s, dur: Math.max(4, Math.round((s.dur * pace) / unit)) * unit }));
  let songOffset = 0;
  const a = story.themeAlign;
  if (a && a.first != null) {
    const idx = (id) => slides.findIndex((s) => s.id === id);
    const iP = idx('prompts'), iT = idx('teaser'), iS = idx('summary');
    if (iP > 0 && iT > iP && iS > iT) {
      const starts = []; let acc = 0; for (const s of slides) { starts.push(acc); acc += s.dur; }
      // Keep at least ~4 s of title cards. If the song sings sooner, the song starts a little late.
      const introV = clamp(a.first, 4, starts[iP]);
      songOffset = a.first - introV;              // song time at video t = 0 (negative = song starts later)
      const v = (songT) => songT - songOffset;    // song time -> video time
      const tT = a.lastChorus != null ? v(a.lastChorus) : null, tS = a.outro != null ? v(a.outro) : null;
      const okT = tT != null && tT > introV + 20, okS = tS != null && okT && tS > tT + 6;
      // The last chorus starts on whichever slide leaves the remaining slides closest to the chorus
      // length (at most the teaser), so the personality reveal always plays inside the final chorus.
      let iC = iT;
      if (okS) {
        const want = tS - tT; let best = Infinity;
        for (let j = iP + 3; j <= iT; j++) { const d = Math.abs(slides.slice(j, iS).reduce((x, s) => x + s.dur, 0) - want); if (d < best) { best = d; iC = j; } }
      }
      let bounds = [[0, iP, introV], [iP, okT ? iC : iS, okT ? tT : (tS ?? null)], [okT ? iC : iS, iS, okS ? tS : null]];
      // Best case: the reveal appears exactly as the chorus sings the personality's name.
      const iR = idx('personality'), tR = a.reveal != null ? v(a.reveal) : null;
      if (okS && iR > iP + 3 && iR < iS && tR != null && tR > tT + 2 && tR < tS - 3) {
        let jC = Math.min(iC, iR - 1), best = Infinity;
        for (let j = iP + 3; j < iR; j++) { const d = Math.abs(slides.slice(j, iR).reduce((x, s) => x + s.dur, 0) - (tR - tT)); if (d < best) { best = d; jC = j; } }
        bounds = [[0, iP, introV], [iP, jC, tT], [jC, iR, tR], [iR, iS, tS]];
      }
      let t0 = 0;
      for (const [from, to, target] of bounds) {
        const seg = slides.slice(from, to), sum = seg.reduce((x, s) => x + s.dur, 0);
        if (target == null || !seg.length) { t0 += sum; continue; }
        const k = clamp((target - t0) / sum, 0.6, seg.length === 1 ? 2 : 1.6); // a lone reveal may hold longer
        // cumulative rounding to the beat keeps cuts musical and the group end on target
        let prev = t0, run = 0;
        seg.forEach((s, j) => { run += s.dur * k; const edge = j === seg.length - 1 ? t0 + sum * k : t0 + Math.round(run / (unit / 2)) * (unit / 2); s.dur = Math.max(2.4, edge - prev); prev += s.dur; });
        t0 = prev;
      }
      const end = v(a.end);
      slides[iS].dur = clamp(end - t0 + 3, 4.5, 16); // the summary holds until the last sung word
    }
  }
  const starts = []; let acc = 0; for (const s of slides) { starts.push(acc); acc += s.dur; }
  return { bpm, unit, slides, starts, total: acc, songOffset };
}
