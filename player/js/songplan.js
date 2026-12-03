// Turns lyrics + the video's own timeline into a timed song plan, so the theme song is exactly as
// long as the video, vocals start within ~3 s, and the final chorus lands on the personality reveal.
import { timeline } from './timing.js';
import { parseSections } from './align.js';

// Returns { total, chunks: [{ tag, lines, ms }] } summing exactly to the video length.
export function songPlan(story, lyrics) {
  const tl = timeline({ ...story, themeAlign: null });
  const secs = parseSections(lyrics);
  const total = tl.total;
  const slideAt = (id) => { const i = tl.slides.findIndex((s) => s.id === id); return i < 0 ? null : tl.starts[i]; };
  // Sung lines share the time evenly up to the summary card; the last section (outro) owns the card.
  // Instrumental pickup under the title cards. The model always sings after a ~2-bar pickup inside the
  // first verse (measured: +4.8 s at 100 bpm), so the verse starts 2 bars early and the first sung
  // line lands on the first number slide.
  const twoBars = (60 / tl.bpm) * 8;
  const intro = Math.min(10, Math.max(3, (slideAt('prompts') ?? 8) - twoBars));
  const end = slideAt('summary') ?? total - 5;
  const body = secs.slice(0, -1), per = (end - intro) / Math.max(1, body.reduce((a, s) => a + s.lines.length, 0));
  const edges = [intro]; let acc = intro;
  body.forEach((s) => { acc += s.lines.length * per; edges.push(acc); });
  edges[edges.length - 1] = end; edges.push(total);
  for (let i = 1; i < edges.length; i++) edges[i] = Math.max(edges[i], edges[i - 1] + 3);
  const chunks = [{ tag: 'Intro', lines: [], ms: Math.round(intro * 1000) }];
  secs.forEach((s, i) => chunks.push({ tag: s.tag, lines: s.lines, ms: Math.round((edges[i + 1] - edges[i]) * 1000) }));
  return { total, chunks };
}
